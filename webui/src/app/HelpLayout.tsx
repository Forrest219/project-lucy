import { Component, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { Button } from "../components/ui";
import { ApiDownloadLink } from "../components/ApiDownloadLink";
import { BrandMark } from "../components/BrandMark";
import { useBrandingDocumentHead } from "../lib/useBranding";
import { apiGet } from "../lib/apiClient";
import { helpTarget } from "../lib/helpNavigation";
import type { HelpNavResponse } from "../lib/types";
import { queryKeys } from "../lib/queryKeys";
import { useHelpPageView } from "./ui-usage-beacon";

const topics = [
  ["quick-start", "使用指南"],
  ["access-governance", "管理指南"],
  ["tools", "开发者接入"],
  ["troubleshooting", "排障"]
] as const;

class ReaderBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="pl-notice" role="alert">
      <p>手册页面未能加载，请检查连接后重试。</p>
      <Button onClick={() => window.location.reload()}>重新加载</Button>{" "}
      <ApiDownloadLink className="pl-inline-link" href="/api/help/handbook" fallbackFilename="handbook.json">下载整本手册原文</ApiDownloadLink>
    </section>;
  }
}

function HelpHeader() {
  const { pathname, search } = useLocation();
  const { data: nav } = useQuery<HelpNavResponse>({ queryKey: queryKeys.helpNav, enabled: false });
  const pathId = pathname.split("/")[2] ?? "";
  const sectionId = new URLSearchParams(search).get("section") ?? "";
  const active = nav && (helpTarget(nav, sectionId) ?? helpTarget(nav, pathId));
  const current = active?.pageId ?? pathId;
  const { data } = useBrandingDocumentHead("系统手册");
  const [brokenLogo, setBrokenLogo] = useState<string>();
  const { data: version } = useQuery({
    queryKey: ["help", "version"],
    queryFn: async () => {
      const info = await apiGet<{ lucyVersion?: string }>("/api/version");
      return typeof info?.lucyVersion === "string" ? info.lucyVersion : null;
    },
    staleTime: Infinity
  });
  const logo = data?.logoUrl;
  const brand = typeof data?.productTitle === "string" && data.productTitle.trim() || "Lucy";
  const activeGroupId = nav?.groups.find((g) => g.items.some((item) => item.id === current))?.id ?? "";
  const isTopicActive = (topicId: string) => {
    if (current === topicId) return true;
    if (topicId === "quick-start") return activeGroupId === "getting-started";
    if (topicId === "access-governance") return activeGroupId === "data-semantic" || activeGroupId === "ops-governance";
    if (topicId === "tools") {
      return current === "tools" || (activeGroupId === "integration-ref" && current !== "troubleshooting") || activeGroupId === "ai-resources";
    }
    return false;
  };
  return <header className="pl-docs-header">
    <div className="pl-docs-bar">
      <Link className="pl-docs-brand" to="/help" aria-current={!current ? "page" : undefined}>
        {logo && logo !== brokenLogo
          ? <img className="pl-brand-mark pl-brand-mark--image" src={logo} alt="" onError={() => setBrokenLogo(logo)} />
          : <BrandMark productTitle={brand} logoUrl={null} />}
        <span translate="no" className="notranslate">{brand}</span>
        <span>系统手册</span>
      </Link>
      <nav aria-label="手册主题">
        <Link to="/start" data-testid="help-start-link">接入首页</Link>
        {topics.map(([id, label]) => <Link key={id} to={`/help/${id}`}
          aria-current={isTopicActive(id) ? "page" : undefined}>{label}</Link>)}
      </nav>
      {version && <span className="notranslate text-xs text-fg-muted" translate="no">{version}</span>}
      <a href="/overview" className="pl-btn pl-btn--secondary pl-btn--sm" title={`进入 ${brand} 管理台（需管理员登录）`}>返回系统概览</a>
    </div>
  </header>;
}

export function HelpLayout({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } }
  }));
  useHelpPageView(useLocation().pathname);
  return <QueryClientProvider client={client}>
    <div className="pl-docs-site">
      <HelpHeader />
      <main className="pl-docs-body">
        <ReaderBoundary>{children}</ReaderBoundary>
      </main>
      <Toaster richColors position="bottom-right" />
    </div>
  </QueryClientProvider>;
}
