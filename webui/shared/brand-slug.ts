export const DEFAULT_BRAND_SLUG = "semantic";
export const BRAND_SLUG_RE = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])$/;

export function isValidBrandSlug(value: string): boolean {
  return BRAND_SLUG_RE.test(value);
}

export function stripTrailingConsoleSuffix(title: string): string {
  const trimmed = title.trim();
  if (/^(webui|console)$/i.test(trimmed)) return "";
  const match = trimmed.match(/^(.*?)\s+(webui|console)$/i);
  if (!match) return trimmed;
  return match[1]!.trim();
}

export function deriveBrandSlug(productName: string, fallback = DEFAULT_BRAND_SLUG): string {
  let slug = productName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  slug = slug.replace(/^-+|-+$/g, "");
  slug = slug.replace(/^[0-9-]+/, "");
  if (slug.length > 32) slug = slug.slice(0, 32);
  slug = slug.replace(/-+$/g, "");
  return isValidBrandSlug(slug) ? slug : fallback;
}
