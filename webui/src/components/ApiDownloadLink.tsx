import { useRef, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { toast } from "sonner";
import {
  downloadApiFile,
  type DownloadApiFileHeaders,
  type DownloadApiFileResult
} from "../lib/downloadApiFile";

type ApiDownloadLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "download"> & {
  href: string;
  /** Used when the server sends no Content-Disposition filename. */
  fallbackFilename: string;
  sourceFile?: boolean;
  /** Prefix of the failure toast, e.g. "导出失败". */
  failurePrefix?: string;
  /** Resolves the URL at click time (e.g. a frozen export snapshot). */
  resolveHref?: () => string | null;
  /** Validate response headers before the file is saved; return message to reject. */
  validateDownloadHeaders?: (headers: DownloadApiFileHeaders | undefined) => string | null;
  /** Called when a download was refused by header validation. */
  onDownloadRejected?: (message: string) => void;
  /** Called when the in-page download failed, with the HTTP status when available. */
  onDownloadFailed?: (
    result: Extract<DownloadApiFileResult, { ok: false }>,
    href: string
  ) => void;
  /** Called after a successful in-page download (not unguarded native/modifier clicks). */
  onDownloaded?: (
    result: Extract<DownloadApiFileResult, { ok: true }>,
    href: string
  ) => void;
};

/**
 * A download link that reports a failed download.
 *
 * Without `validateDownloadHeaders` it stays a real `<a href download>`
 * (open-in-new-tab, no-JS, modified clicks all keep the browser's native
 * behaviour); a plain click is intercepted so the HTTP result is read first and
 * a refusal becomes a visible error (P1-42).
 *
 * With `validateDownloadHeaders` every activation is controlled: modified
 * clicks, auxiliary clicks, context menu and drag are prevented from taking the
 * native link path (which would bypass header validation), and the guarded
 * fetch runs instead.
 */
export function ApiDownloadLink(props: ApiDownloadLinkProps) {
  const {
    href,
    fallbackFilename,
    sourceFile,
    failurePrefix = "下载失败",
    resolveHref,
    validateDownloadHeaders,
    onDownloadRejected,
    onDownloadFailed,
    onDownloaded,
    onClick,
    onAuxClick,
    onContextMenu,
    draggable,
    children,
    ...rest
  } = props;
  const [busy, setBusy] = useState(false);
  const runningRef = useRef(false);
  const guarded = validateDownloadHeaders !== undefined;

  async function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
    if (event.defaultPrevented) return;
    if (modified && !guarded) return;
    event.preventDefault();
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true);
    try {
      const target = resolveHref ? resolveHref() : href;
      if (!target) return;
      const result = await downloadApiFile(
        target,
        fallbackFilename,
        sourceFile,
        validateDownloadHeaders ? { validateHeaders: validateDownloadHeaders } : undefined
      );
      if (!result.ok) {
        if (result.headerRejected) onDownloadRejected?.(result.message);
        onDownloadFailed?.(result, target);
        toast.error(`${failurePrefix}：${result.message}`);
        return;
      }
      onDownloaded?.(result, target);
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }

  return (
    <a
      {...rest}
      href={href}
      download
      draggable={guarded ? false : draggable}
      onClick={(event) => void handleClick(event)}
      onAuxClick={(event) => {
        onAuxClick?.(event);
        if (guarded) event.preventDefault();
      }}
      onContextMenu={(event) => {
        onContextMenu?.(event);
        if (guarded) event.preventDefault();
      }}
      aria-busy={busy || undefined}
    >
      {children}
    </a>
  );
}
