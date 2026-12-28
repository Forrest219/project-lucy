import { useSyncExternalStore } from "react";
import { useAuthOptional } from "../../lib/auth";
import { currentAuthEpoch } from "../../lib/apiClient";

export const base = "/api/admin/data-modeling/observe";
type Capabilities = {
  enabled: boolean;
  pending: boolean;
  actions: string[];
  localActions: string[];
  leaseId: string;
  message?: string;
  loginRequired?: boolean;
  retryAt?: number;
};
const closed: Capabilities = { enabled: false, pending: false, actions: [], localActions: [], leaseId: "" };
const checking = { ...closed, pending: true };
let current = checking;
let probe: AbortController | undefined;
let interval: number | undefined;
let expiry: number | undefined;
let deadline = 0;
let wallDeadline = 0;
let epoch = 0;
const listeners = new Set<() => void>();
const pendingReads = new Set<AbortController>();
// Nothing in this map is persisted to history, the query client or browser storage.
export const listMemory = new Map<string, { filters: Record<string, string>; cursors: string[]; release?: "published" | "staged"; focus?: string; scroll?: number }>();

function publish(next: Capabilities) {
  if (!next.leaseId || next.leaseId !== current.leaseId || next.actions.join() !== current.actions.join()) {
    for (const read of pendingReads) read.abort();
    pendingReads.clear();
    listMemory.clear();
  }
  current = next;
  for (const update of listeners) update();
}

function stop(next: Capabilities) {
  probe?.abort();
  probe = undefined;
  window.clearTimeout(expiry);
  window.clearInterval(interval);
  publish(next);
}

export function revokeObservation() {
  stop({ ...closed, message: "登录状态或权限已变化，请重新核验。" });
}

export function requireLogin() {
  stop({ ...closed, loginRequired: true, message: "登录状态已失效，请重新登录后查看。" });
}

export function validLease(lease: string) {
  return !!lease && current.leaseId === lease && currentAuthEpoch() === epoch && !document.hidden
    && performance.now() < deadline && Date.now() < wallDeadline;
}

export function trackRead(controller: AbortController) {
  pendingReads.add(controller);
  return () => { pendingReads.delete(controller); };
}

function disconnected(retryAt?: number) {
  // Navigation may remain reachable during a service outage. No active lease means no data.
  stop({ ...current, pending: false, leaseId: "", message: "暂时无法核验访问权限，已清除页面数据。", retryAt });
}

async function checkScope() {
  if (probe || document.hidden || !listeners.size) return;
  const renewing = !!current.leaseId;
  if (renewing && !validLease(current.leaseId)) return disconnected();
  const started = performance.now();
  const wall = Date.now();
  const controller = new AbortController();
  probe = controller;
  const timeout = window.setTimeout(() => {
    controller.abort();
    if (probe === controller && !renewing) disconnected();
  }, 1000);
  try {
    const response = await fetch(base + (renewing ? "/scope" : "/capabilities"), {
      signal: controller.signal, credentials: "same-origin", cache: "no-store", redirect: "error"
    });
    const accepted = response.ok && response.status === 200;
    const body = await response.json().catch(() => null);
    if (controller.signal.aborted || probe !== controller || document.hidden || epoch !== currentAuthEpoch()) return;
    const elapsed = Math.max(performance.now() - started, Date.now() - wall);
    if (elapsed >= 1000 || (renewing && !validLease(current.leaseId))) return disconnected();
    if (response.status === 401) return requireLogin();
    if (response.status === 403 || response.status === 404) return stop({ ...closed,
      message: response.status === 404 ? "不存在或不可见" : "当前不可访问，请联系管理员确认权限。" });
    if ([429, 503].includes(response.status)) {
      const delay = Number(body?.error?.retry_after_seconds);
      return disconnected(Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 5) * 1000);
    }
    if (!accepted) throw new Error();
    if (!body) return revokeObservation();
    if (!renewing && body.enabled === false) return stop(closed);
    const actions = renewing ? body.data?.actions : body.actions;
    const duration = Math.min(5000, body.leaseMs);
    if ((renewing ? body.schema_version !== "monitor.v1" || body.result !== "PASS" || body.error !== null : body.enabled !== true)
        || !Array.isArray(actions) || !actions.every(value => typeof value === "string")
        || typeof body.leaseId !== "string" || !body.leaseId || !Number.isFinite(body.leaseMs)
        || elapsed >= duration) return revokeObservation();
    const sorted = [...new Set<string>(actions)].sort();
    const localActions = Array.isArray(body.localActions)
      ? [...new Set<string>(body.localActions.filter((a: unknown) => typeof a === "string"))].sort() : [];
    if (renewing && (body.leaseId !== current.leaseId || sorted.join() !== current.actions.join() || localActions.join() !== current.localActions.join())) {
      return revokeObservation();
    }
    deadline = started + duration;
    wallDeadline = wall + duration;
    window.clearTimeout(expiry);
    expiry = window.setTimeout(() => disconnected(), duration - elapsed);
    if (!renewing) {
      publish({ enabled: true, pending: false, leaseId: body.leaseId, actions: sorted, localActions });
      interval = window.setInterval(checkScope, 3000);
    }
  } catch {
    // A transient timeout must never renew a lease or deliver a late response.
    if (probe === controller && !renewing) disconnected();
  } finally {
    window.clearTimeout(timeout);
    if (probe === controller) probe = undefined;
  }
}

export function retryObservation() {
  if (document.hidden || (current.retryAt ?? 0) > Date.now()) return;
  stop(checking);
  epoch = currentAuthEpoch();
  void checkScope();
}
function hide() { stop(checking); }
function visibility() {
  if (document.hidden) hide();
  else if (!probe && !validLease(current.leaseId)) retryObservation();
}
function resume() { if (current.leaseId && !validLease(current.leaseId)) retryObservation(); }
function restore(event: PageTransitionEvent) { if (event.persisted) visibility(); }

function subscribe(update: () => void) {
  listeners.add(update);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("freeze", hide);
    document.addEventListener("resume", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", resume);
    window.addEventListener("observation-auth-reset", revokeObservation);
    retryObservation();
  }
  return () => {
    listeners.delete(update);
    if (!listeners.size) {
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("freeze", hide);
      document.removeEventListener("resume", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", resume);
      window.removeEventListener("observation-auth-reset", revokeObservation);
      stop(checking);
    }
  };
}

const snapshot = () => current;
const disabled = () => closed;
const idle = () => () => {};
export function useObservationCapabilities() {
  const status = useAuthOptional()?.status;
  const on = status && "dataModelingEnabled" in status && status.dataModelingEnabled === true;
  return useSyncExternalStore(on ? subscribe : idle, on ? snapshot : disabled, disabled);
}
