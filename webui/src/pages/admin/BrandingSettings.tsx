import { FormEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { BrandMark } from "../../components/BrandMark";
import { apiDelete, apiGet, apiPut, ApiError } from "../../lib/apiClient";
import { DEFAULT_BRAND_SLUG, deriveBrandSlug, stripTrailingConsoleSuffix } from "../../../shared/brand-slug";
import { clientServerName } from "../../lib/mcpEndpoint";
import { BRANDING_QUERY_KEY, type BrandingInfo } from "../../lib/branding";

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function BrandingSettings() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [productName, setProductName] = useState("");
  const [productTitle, setProductTitle] = useState("");
  const [tagline, setTagline] = useState("");
  const [brandSlug, setBrandSlug] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: BRANDING_QUERY_KEY,
    queryFn: () => apiGet<BrandingInfo>("/api/branding")
  });

  useEffect(() => {
    if (!query.data) return;
    setProductName(query.data.productNameOverride);
    setProductTitle(query.data.productTitleOverride);
    setTagline(query.data.taglineOverride);
    setBrandSlug(query.data.brandSlugOverride);
  }, [query.data]);

  const saveTextMutation = useMutation({
    mutationFn: () =>
      apiPut<BrandingInfo>("/api/branding", {
        productName,
        productTitle,
        tagline,
        brandSlug
      }),
    onSuccess: (data) => {
      setFormError(null);
      queryClient.setQueryData(BRANDING_QUERY_KEY, data);
      toast.success("品牌外观已保存");
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : "保存失败");
    }
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const contentBase64 = await fileToBase64(file);
      return apiPut<BrandingInfo>("/api/branding/logo", {
        filename: file.name,
        contentBase64
      });
    },
    onSuccess: (data) => {
      setFormError(null);
      queryClient.setQueryData(BRANDING_QUERY_KEY, data);
      toast.success("客户 Logo 已更新");
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : "上传失败");
    }
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiDelete<BrandingInfo>("/api/branding/logo"),
    onSuccess: (data) => {
      setFormError(null);
      queryClient.setQueryData(BRANDING_QUERY_KEY, data);
      toast.success("已恢复默认 Logo");
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : "恢复失败");
    }
  });

  const branding = query.data;
  const previewTitle = productTitle.trim()
    || (productName.trim() ? `${productName.trim()} WebUI` : branding?.defaults.productTitle)
    || "Lucy WebUI";
  const previewTagline = tagline.trim() || branding?.defaults.tagline || "可信 Agent 数据层";
  const previewLogoUrl = branding?.logoUrl ?? null;
  const defaultProductName = branding?.defaults.productName ?? "Lucy";
  const defaultProductTitle = branding?.defaults.productTitle ?? "Lucy WebUI";
  const defaultTagline = branding?.defaults.tagline ?? "可信 Agent 数据层";
  const defaultBrandSlug = branding?.defaults.brandSlug ?? DEFAULT_BRAND_SLUG;
  const customName = productName.trim() || stripTrailingConsoleSuffix(productTitle);
  const previewSlug = brandSlug.trim() || deriveBrandSlug(customName, defaultBrandSlug);
  const isTextDirty = Boolean(
    branding &&
      (productName !== branding.productNameOverride ||
        productTitle !== branding.productTitleOverride ||
        tagline !== branding.taglineOverride ||
        brandSlug !== branding.brandSlugOverride)
  );
  const usingDefaultPlaceholder = Boolean(
    branding &&
      !branding.productNameOverride &&
      !branding.productTitleOverride &&
      !branding.taglineOverride &&
      !branding.brandSlugOverride
  );
  const saveStatus = saveTextMutation.isPending
    ? "正在保存更改…"
    : isTextDirty
      ? "有未保存的更改"
      : "当前没有待保存的更改";
  const logoStatus = !branding
    ? "正在加载 Logo 状态…"
    : branding.hasCustomLogo
      ? `自定义 Logo${branding.logoWidth && branding.logoHeight ? ` · ${branding.logoWidth} × ${branding.logoHeight} 像素` : ""}`
      : "当前使用默认字母标识";

  function onSaveText(event: FormEvent) {
    event.preventDefault();
    saveTextMutation.mutate();
  }

  function onPickFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    uploadMutation.mutate(file);
  }

  return (
    <div className="pl-page">
      <PageHeader
        title="品牌外观"
        description={
          <>
            配置客户 <span className="notranslate" translate="no">Logo</span>、产品简称、产品名称、副标题与客户端配置标识。
          </>
        }
        breadcrumbs={["系统设置"]}
      />

      {query.isLoading && (
        <div className="pl-card p-4 text-sm text-fg-muted" data-testid="branding-loading" aria-busy="true">
          正在读取品牌配置…
        </div>
      )}

      {query.isError && (
        <div className="pl-card p-4 text-sm text-danger" role="alert">
          {query.error instanceof ApiError ? query.error.message : "加载品牌配置失败"}
        </div>
      )}

      {formError && (
        <div className="pl-card p-4 text-sm text-danger" role="alert" data-testid="branding-form-error">
          {formError}
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(280px,360px)] gap-6">
        <div className="grid gap-6">
          <section className="pl-card grid gap-4 p-5" data-testid="branding-logo-section">
            <div className="grid gap-1">
              <h2 className="text-base font-semibold">客户 <span className="notranslate" translate="no">Logo</span></h2>
              <p className="text-sm text-fg-muted" id="branding-logo-help">
                支持{" "}
                <span translate="no" className="notranslate">
                  PNG / JPEG / GIF
                </span>
                ，最大 512 KB。不支持{" "}
                <span translate="no" className="notranslate">
                  SVG / WebP
                </span>
                。超尺寸不会自动裁切，请缩小后再传。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border-default bg-bg-subtle p-4">
              <BrandMark productTitle={previewTitle} logoUrl={previewLogoUrl} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">当前 <span className="notranslate" translate="no">Logo</span></p>
                <p
                  className="text-xs text-fg-muted notranslate"
                  translate="no"
                  id="branding-logo-status"
                >
                  {logoStatus}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="branding-logo-input">
                  选择客户 <span className="notranslate" translate="no">Logo</span> 文件
                </label>
                <input
                  id="branding-logo-input"
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,.png,.jpg,.jpeg,.gif"
                  className="sr-only"
                  data-testid="branding-logo-input"
                  aria-describedby="branding-logo-help branding-logo-status"
                  onChange={onPickFile}
                />
                <button
                  type="button"
                  className="pl-btn pl-btn--primary"
                  disabled={uploadMutation.isPending}
                  data-loading={uploadMutation.isPending ? "true" : undefined}
                  aria-busy={uploadMutation.isPending}
                  aria-describedby="branding-logo-help"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadMutation.isPending
                    ? "上传中…"
                    : branding?.hasCustomLogo
                      ? <>更换 <span className="notranslate" translate="no">Logo</span></>
                      : <>上传 <span className="notranslate" translate="no">Logo</span></>}
                </button>
                <button
                  type="button"
                  className="pl-btn pl-btn--secondary"
                  disabled={!branding?.hasCustomLogo || deleteMutation.isPending}
                  data-loading={deleteMutation.isPending ? "true" : undefined}
                  aria-busy={deleteMutation.isPending}
                  aria-describedby="branding-logo-status"
                  onClick={() => deleteMutation.mutate()}
                >
                  恢复默认 <span className="notranslate" translate="no">Logo</span>
                </button>
              </div>
            </div>
          </section>

          <section className="pl-card grid gap-4 p-5" data-testid="branding-text-section">
            <div className="grid gap-1">
              <h2 className="text-base font-semibold">产品名称与副标题</h2>
              <p className="text-sm text-fg-muted" data-testid="branding-default-status">
                {usingDefaultPlaceholder
                  ? "当前使用默认品牌占位。留空保存即可恢复默认。"
                  : "留空则使用默认文案。产品简称最长 32 个字符，其余文案最长 64 个字符。"}
              </p>
            </div>
            <form className="grid gap-3" onSubmit={onSaveText}>
              <label className="grid gap-1">
                <span className="text-sm font-medium">产品简称</span>
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="输入自定义产品简称"
                  maxLength={32}
                  aria-describedby="branding-product-name-help"
                  data-testid="branding-product-name"
                />
                <p
                  className="text-xs text-fg-muted"
                  id="branding-product-name-help"
                  data-testid="branding-product-name-help"
                >
                  默认值：
                  <span className="notranslate" translate="no">
                    {defaultProductName}
                  </span>
                </p>
              </label>
              <label className="grid gap-1">
                <span className="text-sm font-medium">产品名称</span>
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={productTitle}
                  onChange={(e) => setProductTitle(e.target.value)}
                  placeholder="输入自定义产品名称"
                  maxLength={64}
                  aria-describedby="branding-product-title-help"
                  data-testid="branding-product-title"
                />
                <p
                  className="text-xs text-fg-muted"
                  id="branding-product-title-help"
                  data-testid="branding-product-title-help"
                >
                  默认值：
                  <span className="notranslate" translate="no">
                    {defaultProductTitle}
                  </span>
                </p>
              </label>
              <label className="grid gap-1">
                <span className="text-sm font-medium">副标题</span>
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="输入自定义副标题"
                  maxLength={64}
                  aria-describedby="branding-tagline-help"
                  data-testid="branding-tagline"
                />
                <p
                  className="text-xs text-fg-muted"
                  id="branding-tagline-help"
                  data-testid="branding-tagline-help"
                >
                  默认值：
                  <span className="notranslate" translate="no">
                    {defaultTagline}
                  </span>
                </p>
              </label>
              <label className="grid gap-1">
                <span className="text-sm font-medium">客户端配置标识</span>
                <input
                  className="pl-input notranslate"
                  translate="no"
                  value={brandSlug}
                  onChange={(e) => setBrandSlug(e.target.value)}
                  placeholder="输入客户端配置标识"
                  maxLength={32}
                  aria-describedby="branding-slug-help"
                  data-testid="branding-brand-slug"
                />
                <p
                  className="text-xs text-fg-muted"
                  id="branding-slug-help"
                  data-testid="branding-slug-help"
                >
                  连接名前缀为 2–32 位小写字母、数字或连字符。留空时从自定义产品名或标题生成，无法生成时使用{" "}
                  <span className="notranslate" translate="no">
                    {defaultBrandSlug}
                  </span>
                  。通用连接名为{" "}
                  <span className="notranslate" translate="no">
                    {clientServerName(previewSlug)}
                  </span>
                  。
                </p>
              </label>
              <div className="flex items-center justify-between gap-3 border-t border-border-default pt-4">
                <p className="text-xs text-fg-muted" id="branding-save-status" aria-live="polite">
                  {saveStatus}
                </p>
                <button
                  type="submit"
                  className="pl-btn pl-btn--primary"
                  disabled={!isTextDirty || saveTextMutation.isPending}
                  data-loading={saveTextMutation.isPending ? "true" : undefined}
                  aria-busy={saveTextMutation.isPending}
                  aria-describedby="branding-save-status"
                >
                  {saveTextMutation.isPending ? "保存中…" : "保存品牌文案"}
                </button>
              </div>
            </form>
          </section>
        </div>

        <aside className="pl-card grid h-fit gap-4 p-5" data-testid="branding-preview">
          <div className="grid gap-1">
            <h2 className="text-base font-semibold">预览</h2>
            <p className="text-sm text-fg-muted">输入时实时更新，保存后应用到实际界面。</p>
          </div>
          <div className="grid gap-4">
            <figure className="grid gap-2">
              <figcaption className="text-xs font-medium text-fg-muted">侧栏品牌区</figcaption>
              <div
                className="rounded-lg border border-border-default bg-bg-surface p-3 shadow-card"
                data-testid="branding-sidebar-preview"
                aria-label="侧栏品牌区预览"
              >
                <div className="flex items-center gap-2 notranslate" translate="no">
                  <BrandMark productTitle={previewTitle} logoUrl={previewLogoUrl} />
                  <div className="pl-brand-text">
                    <strong className="pl-brand-title">{previewTitle}</strong>
                    <span className="pl-brand-tagline notranslate" translate="no">
                      {previewTagline}
                    </span>
                  </div>
                </div>
                <div className="mt-4 grid gap-2" aria-hidden="true">
                  <span className="h-2 w-3/4 rounded-pill bg-bg-muted" />
                  <span className="h-2 w-1/2 rounded-pill bg-bg-muted" />
                </div>
              </div>
            </figure>

            <figure className="grid gap-2">
              <figcaption className="text-xs font-medium text-fg-muted">登录页</figcaption>
              <div
                className="rounded-lg border border-border-default bg-bg-muted p-4"
                data-testid="branding-login-preview"
                aria-label="登录页预览"
              >
                <div className="rounded-md border border-border-default bg-bg-surface p-4 shadow-card">
                  <div className="flex items-center gap-2 notranslate" translate="no">
                    <BrandMark productTitle={previewTitle} logoUrl={previewLogoUrl} />
                    <strong className="min-w-0 truncate text-lg">{previewTitle}</strong>
                  </div>
                  <div className="mt-3 grid gap-2" aria-hidden="true">
                    <span className="h-8 w-full rounded-md border border-border-default bg-bg-surface" />
                    <span className="h-8 w-full rounded-md border border-border-default bg-bg-surface" />
                  </div>
                </div>
              </div>
            </figure>
          </div>
        </aside>
      </div>
    </div>
  );
}
