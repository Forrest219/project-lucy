export type BrandingDefaults = {
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
};

export type BrandingInfo = {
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
  defaults: BrandingDefaults;
};

export const BRANDING_QUERY_KEY = ["branding"] as const;

export const DEFAULT_FAVICON_HREF = "/favicon.ico";

export function browserDocumentTitle(productTitle: string | null | undefined, pageLabel?: string | null): string {
  const title = (typeof productTitle === "string" ? productTitle.trim() : "") || "Lucy WebUI";
  const label = pageLabel?.trim();
  if (!label) return title;
  return `${label} · ${title}`;
}
