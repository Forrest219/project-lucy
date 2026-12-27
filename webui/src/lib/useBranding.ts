import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_BRAND_SLUG } from "../../shared/brand-slug";
import { apiGet } from "./apiClient";
import {
  BRANDING_QUERY_KEY,
  DEFAULT_FAVICON_HREF,
  browserDocumentTitle,
  type BrandingInfo
} from "./branding";

const FALLBACK: BrandingInfo = {
  productName: "Lucy",
  productTitle: "Lucy WebUI",
  tagline: "可信 Agent 数据层",
  brandSlug: DEFAULT_BRAND_SLUG,
  productNameOverride: "",
  productTitleOverride: "",
  taglineOverride: "",
  brandSlugOverride: "",
  hasCustomLogo: false,
  logoUrl: null,
  logoContentType: null,
  logoWidth: null,
  logoHeight: null,
  updatedAt: null,
  defaults: {
    productName: "Lucy",
    productTitle: "Lucy WebUI",
    tagline: "可信 Agent 数据层",
    brandSlug: DEFAULT_BRAND_SLUG
  }
};

export function useBranding() {
  return useQuery({
    queryKey: BRANDING_QUERY_KEY,
    queryFn: () => apiGet<BrandingInfo>("/api/branding"),
    staleTime: 30_000,
    placeholderData: FALLBACK
  });
}

export function brandingMarkLetter(productTitle: string): string {
  const trimmed = productTitle.trim();
  if (!trimmed) return "L";
  return [...trimmed][0]?.toUpperCase() ?? "L";
}

function faviconLink(): HTMLLinkElement {
  const existing = document.querySelector("link[rel='icon']") as HTMLLinkElement | null;
  if (existing) return existing;
  const link = document.createElement("link");
  link.rel = "icon";
  document.head.appendChild(link);
  return link;
}

export function syncBrowserBranding(branding: BrandingInfo | undefined, pageLabel?: string | null): void {
  // QA–043 阶段 4：接口返回不完整载荷（例如仅 `{}`）时也按缺省品牌合成，不能让 `.trim()` 抛出并带崩整页渲染。
  const view = branding ?? FALLBACK;
  const productTitle =
    typeof view.productTitle === "string" && view.productTitle.trim().length > 0
      ? view.productTitle
      : FALLBACK.productTitle;
  document.title = browserDocumentTitle(productTitle, pageLabel);
  const link = faviconLink();
  const logoUrl = typeof view.logoUrl === "string" && view.logoUrl ? view.logoUrl : null;
  if (view.hasCustomLogo === true && logoUrl) {
    const stamp = view.updatedAt ? encodeURIComponent(view.updatedAt) : "1";
    const href = logoUrl.includes("?") ? logoUrl : `${logoUrl}?v=${stamp}`;
    link.href = href;
    if (typeof view.logoContentType === "string" && view.logoContentType) link.type = view.logoContentType;
  } else {
    link.href = DEFAULT_FAVICON_HREF;
    link.removeAttribute("type");
  }
}

export function useBrandingDocumentHead(pageLabel?: string | null) {
  const query = useBranding();
  useEffect(() => {
    syncBrowserBranding(query.data, pageLabel);
  }, [query.data, pageLabel]);
  return query;
}
