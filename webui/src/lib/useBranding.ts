import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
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
  brandSlug: "lucy",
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
    brandSlug: "lucy"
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
  const view = branding ?? FALLBACK;
  document.title = browserDocumentTitle(view.productTitle, pageLabel);
  const link = faviconLink();
  if (view.hasCustomLogo && view.logoUrl) {
    const stamp = view.updatedAt ? encodeURIComponent(view.updatedAt) : "1";
    const href = view.logoUrl.includes("?") ? view.logoUrl : `${view.logoUrl}?v=${stamp}`;
    link.href = href;
    if (view.logoContentType) link.type = view.logoContentType;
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
