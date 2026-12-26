/**
 * Download a file from an authenticated API endpoint and tell the caller what
 * really happened.
 *
 * Why: a plain `<a href="/api/…" download>` leaves every HTTP failure to the
 * browser's own download bar — the page says nothing (P1-42). This helper fetches
 * once, reads the status, and only then hands the bytes to the browser.
 *
 * Main-path escape: a file larger than LARGE_DOWNLOAD_BYTES is not buffered in
 * memory; the response is cancelled and the browser's native download takes over
 * (no failure feedback for that rare case, same as before).
 */

export const LARGE_DOWNLOAD_BYTES = 100 * 1024 * 1024;

export type DownloadApiFileHeaders = {
  /** `X-Audit-Export-Row-Count` (legacy `X-Lucy-Export-Row-Count`), rows in this page. */
  rowCount: number | null;
  /** `X-Audit-Export-Next-Cursor` (legacy `X-Lucy-Export-Next-Cursor`), when this page has more rows. */
  nextCursor: string | null;
  /** `X-Export-Max-Id`, the frozen snapshot upper edge. */
  maxId: string | null;
};

export type DownloadApiFileResult =
  | { ok: true; filename: string; size: number; native?: undefined; headers?: DownloadApiFileHeaders; href?: string }
  | { ok: true; native: true; filename: string; size?: undefined; headers?: DownloadApiFileHeaders; href?: string }
  | { ok: false; message: string; status?: number };

function readHeaderWithFallback(headers: Headers, canonical: string, legacy: string): string | null {
  for (const name of [canonical, legacy]) {
    const value = headers.get(name);
    if (value !== null && value.trim() !== "") return value;
  }
  return null;
}

function readExportHeaders(response: Response): DownloadApiFileHeaders | undefined {
  // REQ-0262 SC-02: canonical X-Audit-* first, legacy X-Lucy-* fallback.
  const rowCountRaw = readHeaderWithFallback(response.headers, "x-audit-export-row-count", "x-lucy-export-row-count");
  const nextCursor = readHeaderWithFallback(response.headers, "x-audit-export-next-cursor", "x-lucy-export-next-cursor");
  const maxId = response.headers.get("x-export-max-id");
  const rowCount = rowCountRaw !== null && /^\d+$/.test(rowCountRaw.trim()) ? Number(rowCountRaw.trim()) : null;
  if (rowCount === null && !nextCursor && !maxId) return undefined;
  return {
    rowCount,
    nextCursor: nextCursor && nextCursor.trim() ? nextCursor.trim() : null,
    maxId: maxId && maxId.trim() ? maxId.trim() : null
  };
}

function withQueryParam(href: string, key: string, value: string): string {
  const [base, hash] = href.split("#", 2);
  const [pathPart, queryPart] = (base ?? href).split("?", 2);
  const params = new URLSearchParams(queryPart ?? "");
  params.set(key, value);
  const query = params.toString();
  return `${pathPart}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8 = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, ""));
    } catch {
      /* fall through to the plain filename */
    }
  }
  return header.match(/filename\s*=\s*"?([^";]+)"?/)?.[1]?.trim() ?? null;
}

async function failureMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown } | string };
    const message = typeof body.error === "string" ? body.error : body.error?.message;
    if (typeof message === "string" && message.trim()) return message;
  } catch {
    /* not an error envelope */
  }
  return `请求失败（HTTP ${response.status}）`;
}

function clickAnchor(href: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function downloadApiFile(href: string, fallbackFilename: string): Promise<DownloadApiFileResult> {
  let response: Response;
  try {
    response = await fetch(href, { credentials: "same-origin" });
  } catch {
    return { ok: false, message: "网络请求未完成" };
  }
  if (!response.ok) {
    return { ok: false, message: await failureMessage(response), status: response.status };
  }

  const filename = filenameFromContentDisposition(response.headers.get("content-disposition")) ?? fallbackFilename;
  const headers = readExportHeaders(response);
  // D11: the browser's second request (large-file hand-off) carries the same
  // frozen `maxId` bound; the first response headers are read before cancel.
  const finalHref = headers?.maxId ? withQueryParam(href, "maxId", headers.maxId) : href;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > LARGE_DOWNLOAD_BYTES) {
    void response.body?.cancel();
    clickAnchor(finalHref, filename);
    return { ok: true, native: true, filename, ...(headers ? { headers, href: finalHref } : {}) };
  }

  const blob = await response.blob();
  if (blob.size === 0) return { ok: false, message: "服务端返回了空文件" };
  const url = URL.createObjectURL(blob);
  try {
    clickAnchor(url, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
  return { ok: true, filename, size: blob.size, ...(headers ? { headers, href: finalHref } : {}) };
}
