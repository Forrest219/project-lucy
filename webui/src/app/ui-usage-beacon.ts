import { useEffect } from "react";
import { apiPost } from "../lib/apiClient";
import type { AuthStatus } from "../lib/auth";

export const UI_PAGE_VIEW_DEBOUNCE_MS = 300;

export function shouldRecordPageView(status: AuthStatus | null, pathname: string): boolean {
  if (pathname === "/login") return false;
  if (!status) return false;
  if (status.mode === "open") return true;
  return status.me != null;
}

export function useUiPageViewBeacon(pathname: string, status: AuthStatus | null): void {
  const record = shouldRecordPageView(status, pathname);
  useEffect(() => {
    if (!record) return;
    const handle = window.setTimeout(() => {
      void apiPost("/api/admin/ui-usage/page-view", { pathname }).catch(() => {
        // Observation must not interrupt navigation.
      });
    }, UI_PAGE_VIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [pathname, record]);
}

// Public reading never mounts the auth provider. A status failure must not be
// interpreted as open mode. The guarded POST alone determines the actor.
export function useHelpPageView(pathname: string): void {
  useEffect(() => {
    if (pathname.length > 512) return;
    const check = new AbortController();
    let expiry: number | undefined;
    const timer = window.setTimeout(async () => {
      expiry = window.setTimeout(() => check.abort(), 5000);
      try {
        const response = await fetch("/api/auth/status", {
          credentials: "same-origin", cache: "no-store", signal: check.signal
        });
        if (!response.ok) return;
        const { ok, data } = await response.json() as { ok: boolean; data: AuthStatus };
        if (check.signal.aborted || !ok || !(data?.mode === "open" || (data?.mode === "required" && data.me?.id))) return;
        // Do not invoke the management client's auth refresh on a late 401.
        const result = await fetch("/api/admin/ui-usage/page-view", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pathname })
        });
        if (!result.ok) return;
      } catch {
        // Telemetry is optional. Navigation, logout and timeouts never retry it.
      } finally {
        window.clearTimeout(expiry);
      }
    }, UI_PAGE_VIEW_DEBOUNCE_MS);
    return () => {
      check.abort();
      window.clearTimeout(timer);
      window.clearTimeout(expiry);
    };
  }, [pathname]);
}
