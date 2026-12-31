/**
 * Lucy product version (customer-facing).
 * Injected at Vite build time from repo-root VERSION / LUCY_VERSION env.
 * Independent of bundled KTX (`LUCY_BUNDLED_KTX_VERSION`).
 */
const FALLBACK = "0.46.0";
const PRODUCT_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const LUCY_PREVIEW_LABEL = "Preview";
export const LUCY_STAGE_UNRECORDED_NOTICE = "阶段未记录";
export const LUCY_VERSION_CONFLICT_NOTICE = "版本信息不一致";
export const LUCY_NO_VERSION_NOTICE = "未取得版本";
export const LUCY_UNTRUSTED_VERSION_NOTICE = "未取得可信数字";

export type HealthVersionPayload = {
  productVersion?: unknown;
  lucyVersion?: unknown;
  gitSha?: unknown;
  gitDirty?: unknown;
  bundledKtxVersion?: unknown;
  releaseChannel?: unknown;
  candidateVersion?: unknown;
  displayVersion?: unknown;
};

export type VersionDisplay = {
  productVersion: string | null;
  productText: string;
  preview: boolean;
  stageUnrecorded: boolean;
  versionConflict: boolean;
  noVersion: boolean;
  untrustedVersion: boolean;
};

export function normalizeLucyProductVersion(version: string): string | undefined {
  const normalized = version.trim().replace(/^v/i, "");
  return PRODUCT_VERSION_RE.test(normalized) ? normalized : undefined;
}

const injectedVersion =
  (typeof import.meta !== "undefined" &&
    typeof import.meta.env?.VITE_LUCY_VERSION === "string" &&
    import.meta.env.VITE_LUCY_VERSION.trim()) || FALLBACK;

export const LUCY_VERSION: string = normalizeLucyProductVersion(injectedVersion) ?? FALLBACK;

/** Product version label, e.g. `0.30.0`. */
export function formatLucyVersionLabel(version: string = LUCY_VERSION): string {
  const normalized = normalizeLucyProductVersion(version);
  return normalized ?? "unknown";
}

/**
 * REQ-030-072 §3.3 — resolve what the version page may trust and display from
 * one `/api/health` payload. Never invents a number and never falls back to the
 * legacy key when the canonical primary key is present but illegal.
 */
export function resolveVersionDisplay(payload: HealthVersionPayload | null | undefined): VersionDisplay {
  const health = payload ?? {};
  const rawProduct = health.productVersion;
  const rawLegacy = health.lucyVersion;

  const productString = typeof rawProduct === "string" ? rawProduct.trim() : null;
  const hasProductValue = productString !== null && productString !== "";
  const hasProductInvalidType = rawProduct !== undefined && rawProduct !== null && typeof rawProduct !== "string";

  const legacyString = typeof rawLegacy === "string" ? rawLegacy.trim() : null;
  const hasLegacyValue = legacyString !== null && legacyString !== "";
  const hasLegacyInvalidType = rawLegacy !== undefined && rawLegacy !== null && typeof rawLegacy !== "string";

  let productVersion: string | null = null;
  let primaryStrict = false;
  let untrustedVersion = false;
  let noVersion = false;

  if (hasProductValue && productString !== null) {
    if (PRODUCT_VERSION_RE.test(productString)) {
      productVersion = productString;
      primaryStrict = true;
    } else {
      // Canonical primary key present but illegal: never fall back to legacy.
      untrustedVersion = true;
    }
  } else if (hasProductInvalidType) {
    untrustedVersion = true;
  } else if (hasLegacyValue && legacyString !== null) {
    const normalized = normalizeLucyProductVersion(legacyString);
    if (normalized) productVersion = normalized;
    else untrustedVersion = true;
  } else if (hasLegacyInvalidType) {
    untrustedVersion = true;
  } else {
    noVersion = true;
  }

  let versionConflict = false;
  if (productVersion !== null) {
    if (hasLegacyValue && legacyString !== null) {
      const normalizedLegacy = normalizeLucyProductVersion(legacyString);
      if (normalizedLegacy !== productVersion) versionConflict = true;
    } else if (hasLegacyInvalidType) {
      versionConflict = true;
    }
  }

  const expectedDisplay = productVersion !== null ? `${productVersion} ${LUCY_PREVIEW_LABEL}` : null;
  const preview =
    !versionConflict &&
    primaryStrict &&
    productVersion !== null &&
    !untrustedVersion &&
    health.releaseChannel === "preview" &&
    health.candidateVersion === null &&
    expectedDisplay !== null &&
    health.displayVersion === expectedDisplay;

  return {
    productVersion,
    productText: productVersion ?? "unknown",
    preview,
    stageUnrecorded: !preview,
    versionConflict,
    noVersion,
    untrustedVersion
  };
}
