// REQ-0283 — Token first-show MCP config download helpers.
// Filename: {productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt
// Content: caller-supplied snippet text; MIME always text/plain;charset=utf-8.

const SEGMENT_MAX = 48;

export function slugifyForDownloadFilename(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const replaced = trimmed
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!replaced) return fallback;
  const chars = [...replaced];
  if (chars.length <= SEGMENT_MAX) return replaced;
  return chars.slice(0, SEGMENT_MAX).join("").replace(/-+$/g, "") || fallback;
}

export function formatLocalStamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

export function stampFromCreatedIso(createdIso: string | null | undefined, now: Date = new Date()): string {
  if (createdIso) {
    const parsed = Date.parse(createdIso);
    if (Number.isFinite(parsed)) return formatLocalStamp(new Date(parsed));
  }
  return formatLocalStamp(now);
}

export type BuildTokenConfigDownloadFilenameInput = {
  productTitle: string | null | undefined;
  agentId: string | null | undefined;
  createdIso: string | null | undefined;
  now?: Date;
  defaultProductTitle?: string;
};

export type BuildTokenConfigDownloadFilenameResult =
  | { ok: true; filename: string }
  | { ok: false; reason: "missing_agent_id" };

export function buildTokenConfigDownloadFilename(
  input: BuildTokenConfigDownloadFilenameInput
): BuildTokenConfigDownloadFilenameResult {
  const defaultTitle = input.defaultProductTitle?.trim() || "Lucy";
  const productSlug = slugifyForDownloadFilename(input.productTitle ?? "", defaultTitle);
  const agentRaw = (input.agentId ?? "").trim();
  if (!agentRaw) return { ok: false, reason: "missing_agent_id" };
  const agentSlug = slugifyForDownloadFilename(agentRaw, "");
  if (!agentSlug) return { ok: false, reason: "missing_agent_id" };
  const stamp = stampFromCreatedIso(input.createdIso, input.now);
  return { ok: true, filename: `${productSlug}-token-${agentSlug}-${stamp}.txt` };
}

export type DownloadTextFileResult = { ok: true } | { ok: false; message: string };

export function downloadTextFile(filename: string, content: string): DownloadTextFileResult {
  try {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error && err.message.trim() ? err.message : "配置文件下载失败";
    return { ok: false, message };
  }
}
