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
export const DEFAULT_PRODUCT_TITLE = "Lucy WebUI";
export const DEFAULT_TAGLINE = "可信 Agent 数据层";
export const MAX_LOGO_BYTES = 512 * 1024;
export const MAX_BRAND_TEXT_CHARS = 64;
export const MIN_LOGO_PX = 32;
export const MAX_LOGO_PX = 160;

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

export type BrandingLogoMeta = {
  filename: string;
  contentType: string;
  width: number;
  height: number;
  updatedAt: string;
};

export type BrandingConfig = {
  version: string;
  productTitle: string;
  tagline: string;
  logo: BrandingLogoMeta | null;
};

export type BrandingPublicView = {
  productTitle: string;
  tagline: string;
  productTitleOverride: string;
  taglineOverride: string;
  hasCustomLogo: boolean;
  logoUrl: string | null;
  logoContentType: string | null;
  logoWidth: number | null;
  logoHeight: number | null;
  updatedAt: string | null;
  defaults: {
    productTitle: string;
    tagline: string;
  };
};

export class BrandingValidationError extends Error {
  code = "BRANDING_INVALID";
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "BrandingValidationError";
  }
}

function emptyConfig(): BrandingConfig {
  return { version: "1", productTitle: "", tagline: "", logo: null };
}

function normalizeTextField(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") {
    throw new BrandingValidationError("产品名称与副标题必须是字符串");
  }
  const trimmed = raw.trim();
  if ([...trimmed].length > MAX_BRAND_TEXT_CHARS) {
    throw new BrandingValidationError(`文案最长 ${MAX_BRAND_TEXT_CHARS} 个字符`);
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(trimmed)) {
    throw new BrandingValidationError("文案含非法控制字符");
  }
  return trimmed;
}

function normalizeLogo(raw: unknown): BrandingLogoMeta | null {
  if (!raw || typeof raw !== "object") return null;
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

function normalizeConfig(raw: unknown): BrandingConfig {
  if (!raw || typeof raw !== "object") return emptyConfig();
  const doc = raw as Record<string, unknown>;
  return {
    version: typeof doc.version === "string" && doc.version.trim() ? doc.version.trim() : "1",
    productTitle: typeof doc.productTitle === "string" ? doc.productTitle.trim() : "",
    tagline: typeof doc.tagline === "string" ? doc.tagline.trim() : "",
    logo: normalizeLogo(doc.logo)
  };
}

function serializeConfig(config: BrandingConfig): string {
  const doc: Record<string, unknown> = {
    version: config.version || "1",
    productTitle: config.productTitle,
    tagline: config.tagline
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
};

let configCache: BrandingConfigCache | null = null;

/** 带代次与首读 stat/可读性校验的配置读（公开 GET /api/branding 用；写路径直接读盘）。 */
export async function loadBrandingConfigCached(projectRoot: string): Promise<BrandingConfig> {
  if (!fastPathEnabled()) return (await readBrandingState(projectRoot)).config;
  const paths = await loadContentPaths();
  let abs: string;
  try {
    abs = await assertReadable(paths, projectRoot, BRANDING_YAML_REL);
  } catch {
    configCache = null;
    return (await readBrandingState(projectRoot)).config;
  }
  const yamlStat = await statKeyOf(abs);
  if (
    configCache &&
    configCache.projectRoot === projectRoot &&
    configCache.generation === brandingGeneration &&
    yamlStat &&
    sameStatKey(configCache.yamlStat, yamlStat)
  ) {
    return configCache.config;
  }
  const state = await readBrandingState(projectRoot);
  if (yamlStat && (state.kind === "valid_empty" || state.kind === "valid_override")) {
    configCache = { projectRoot, generation: brandingGeneration, yamlStat, config: state.config };
  } else {
    configCache = null;
  }
  return state.config;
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

/** 带代次与首读 mtime/size 校验的 Logo 字节读（公开 GET /api/branding/logo 用）。 */
export async function readBrandingLogoBytesCached(
  projectRoot: string
): Promise<{ buffer: Buffer; contentType: string; updatedAt: string } | null> {
  if (!fastPathEnabled()) return readBrandingLogoBytes(projectRoot);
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
  const state = await readBrandingState(projectRoot);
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

export type BrandingReadKind =
  | "missing"
  | "valid_empty"
  | "valid_override"
  | "corrupted"
  | "unreadable";

export type BrandingReadState = {
  kind: BrandingReadKind;
  config: BrandingConfig;
};

function brandingHasOverride(config: BrandingConfig): boolean {
  return Boolean(config.productTitle.trim() || config.tagline.trim() || config.logo);
}

function brandingFieldsCorrupt(raw: unknown): boolean {
  if (raw === null || raw === undefined) return false;
  if (typeof raw !== "object" || Array.isArray(raw)) return true;
  const doc = raw as Record<string, unknown>;
  for (const field of ["productTitle", "tagline", "productName", "brandSlug"]) {
    if (doc[field] !== undefined && doc[field] !== null && typeof doc[field] !== "string") return true;
  }
  if (
    doc.version !== undefined &&
    doc.version !== null &&
    typeof doc.version !== "string" &&
    (typeof doc.version !== "number" || !Number.isFinite(doc.version))
  ) {
    return true;
  }
  if (doc.logo !== undefined && doc.logo !== null && (typeof doc.logo !== "object" || Array.isArray(doc.logo))) return true;
  return false;
}

/**
 * REQ-0260 / REQ-0261 统一 6 态受控读取。损坏或不可读时不沿用缓存，调用方自行决定回退。
 * `recovered_after_refresh` 不是独立 kind：修复后下一次读取立即回到 valid_* / missing。
 */
export async function readBrandingState(projectRoot: string): Promise<BrandingReadState> {
  try {
    const paths = await loadContentPaths();
    let abs: string;
    try {
      abs = await assertReadable(paths, projectRoot, BRANDING_YAML_REL);
    } catch (error) {
      if (error instanceof ForbiddenPathError) return { kind: "unreadable", config: emptyConfig() };
      throw error;
    }
    let text: string;
    try {
      text = await readFile(abs, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return { kind: "missing", config: emptyConfig() };
      return { kind: "unreadable", config: emptyConfig() };
    }
    let parsed: unknown;
    try {
      parsed = parse(text);
    } catch {
      return { kind: "corrupted", config: emptyConfig() };
    }
    if (brandingFieldsCorrupt(parsed)) return { kind: "corrupted", config: emptyConfig() };
    const config = normalizeConfig(parsed);
    return { kind: brandingHasOverride(config) ? "valid_override" : "valid_empty", config };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing", config: emptyConfig() };
    return { kind: "unreadable", config: emptyConfig() };
  }
}

export async function loadBrandingConfig(projectRoot?: string): Promise<BrandingConfig> {
  const root = projectRoot ?? (await resolveProjectRoot());
  try {
    const paths = await loadContentPaths();
    const abs = await assertReadable(paths, root, BRANDING_YAML_REL);
    const text = await readFile(abs, "utf8");
    return normalizeConfig(parse(text));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyConfig();
    if (error instanceof ForbiddenPathError) return emptyConfig();
    throw error;
  }
}

export function effectiveProductTitle(config: BrandingConfig): string {
  return config.productTitle.trim() || DEFAULT_PRODUCT_TITLE;
}

export function effectiveTagline(config: BrandingConfig): string {
  return config.tagline.trim() || DEFAULT_TAGLINE;
}

export function toPublicView(config: BrandingConfig): BrandingPublicView {
  const hasCustomLogo = Boolean(config.logo);
  const updatedAt = config.logo?.updatedAt ?? null;
  return {
    productTitle: effectiveProductTitle(config),
    tagline: effectiveTagline(config),
    productTitleOverride: config.productTitle,
    taglineOverride: config.tagline,
    hasCustomLogo,
    logoUrl: hasCustomLogo
      ? `/api/branding/logo?v=${encodeURIComponent(updatedAt ?? "1")}`
      : null,
    logoContentType: config.logo?.contentType ?? null,
    logoWidth: config.logo?.width ?? null,
    logoHeight: config.logo?.height ?? null,
    updatedAt,
    defaults: {
      productTitle: DEFAULT_PRODUCT_TITLE,
      tagline: DEFAULT_TAGLINE
    }
  };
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

export async function updateBrandingText(
  projectRoot: string,
  input: { productTitle?: string; tagline?: string },
  request: FastifyRequest
): Promise<BrandingPublicView> {
  bumpBrandingGeneration();
  const current = await loadBrandingConfig(projectRoot);
  const next: BrandingConfig = {
    ...current,
    productTitle:
      input.productTitle !== undefined ? normalizeTextField(input.productTitle) : current.productTitle,
    tagline: input.tagline !== undefined ? normalizeTextField(input.tagline) : current.tagline
  };
  const actor = auditActor(request);
  await auditedWriteFile(projectRoot, BRANDING_YAML_REL, serializeConfig(next), {
    enabled: true,
    changeType: "branding.update",
    assetKind: "governance",
    operation: "update",
    targetId: "branding",
    oldSummary: { productTitle: current.productTitle, tagline: current.tagline },
    newSummary: { productTitle: next.productTitle, tagline: next.tagline },
    ...actor,
    source: "webui"
  });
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
  bumpBrandingGeneration();
  const buffer = decodeLogoBase64(input.contentBase64);
  const validated = validateLogoBuffer(buffer, input.filename.trim());
  const filename = `logo${validated.ext}`;
  const relPath = logoRelPath(filename);
  const updatedAt = new Date().toISOString();
  const current = await loadBrandingConfig(projectRoot);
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
  return toPublicView(next);
}

export async function deleteBrandingLogo(
  projectRoot: string,
  request: FastifyRequest
): Promise<BrandingPublicView> {
  bumpBrandingGeneration();
  const current = await loadBrandingConfig(projectRoot);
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
  return toPublicView(next);
}

export async function readBrandingLogoBytes(
  projectRoot: string
): Promise<{ buffer: Buffer; contentType: string; updatedAt: string } | null> {
  const config = await loadBrandingConfig(projectRoot);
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
    // P1-84 类 A：公开读走代次缓存；无 MCP／展示构建／重扫描。
    return runAsPublicEntry(async () => {
      const projectRoot = await resolveProjectRoot();
      const config = await loadBrandingConfigCached(projectRoot);
      return { ok: true, data: toPublicView(config) };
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
    Body: { productTitle?: string; tagline?: string };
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
    const projectRoot = await resolveProjectRoot();
    const data = await deleteBrandingLogo(projectRoot, request);
    return reply.send({ ok: true, data });
  });
}
