import type { HelpHandbook, HelpNavResponse } from "./types";

function own<T>(map: Record<string, T> | undefined, key: string): T | undefined {
  return key && map && Object.hasOwn(map, key) ? map[key] : undefined;
}

export function helpTarget(nav: HelpNavResponse, id: string) {
  return own(nav.sectionToPage, id) ??
    own(nav.sectionToPage, own(nav.legacySectionMap, id) ?? "");
}

export function handbookTarget(book: HelpHandbook, id: string) {
  const known = (candidate: string) => book.toc.some(t => t.id === candidate);
  if (known(id)) return id;
  const alias = own(book.legacySectionMap, id);
  return alias && known(alias) ? alias : "";
}

export function helpHref(nav: HelpNavResponse, id: string) {
  const target = helpTarget(nav, id);
  if (!target) return undefined;
  const { pageId, anchorId } = target;
  return `/help/${encodeURIComponent(pageId)}` +
    (anchorId && anchorId !== pageId ? `?section=${encodeURIComponent(anchorId)}` : "");
}
