/**
 * REQ-0222 D10 — in-process write registration and response tickets.
 * Single instance only. A ticket is invalid after a relevant write begins,
 * after commit, after A→B→A, and after process restart.
 */
import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";

export type D10Domain = "config" | "policy" | "exposure";

type DomainState = { epoch: bigint; ready: boolean };

const bootId = randomBytes(8).toString("hex");
const domains = new Map<D10Domain, DomainState>();
const pending = new Map<string, Set<D10Domain>>();
const tickets = new WeakMap<ServerResponse, D10Ticket>();
let root = 1n;
let ready = true;
let opSeq = 0;

export type D10Ticket = {
  bootId: string;
  root: string;
  domains: Record<string, string>;
};

function state(domain: D10Domain): DomainState {
  const current = domains.get(domain);
  if (current) return current;
  const created = { epoch: 1n, ready: true };
  domains.set(domain, created);
  return created;
}

export function d10BootId(): string {
  return bootId;
}

export function pinD10Ticket(domainList: readonly D10Domain[] = ["config", "policy", "exposure"]): D10Ticket {
  const snapshot: Record<string, string> = {};
  for (const domain of domainList) snapshot[domain] = state(domain).epoch.toString();
  return { bootId, root: root.toString(), domains: snapshot };
}

export function attachD10Ticket(res: ServerResponse, ticket: D10Ticket = pinD10Ticket()): void {
  tickets.set(res, ticket);
}

export function d10TicketOf(res: ServerResponse): D10Ticket | undefined {
  return tickets.get(res);
}

/** Synchronous. Call immediately before the first visible write. */
export function beginD10Write(domainsToTouch: readonly D10Domain[]): string {
  if (!ready) throw new Error("d10_registry_not_ready");
  const opId = `d10-${++opSeq}`;
  const set = new Set(domainsToTouch);
  for (const domain of set) state(domain).epoch += 1n;
  pending.set(opId, set);
  return opId;
}

/** Synchronous. Call after the write commits or rolls back. */
export function finishD10Write(opId: string): void {
  const set = pending.get(opId);
  if (!set) return;
  for (const domain of set) state(domain).epoch += 1n;
  pending.delete(opId);
}

export async function withD10Write<T>(domainsToTouch: readonly D10Domain[], work: () => Promise<T>): Promise<T> {
  const opId = beginD10Write(domainsToTouch);
  try {
    return await work();
  } finally {
    finishD10Write(opId);
  }
}

export function d10SendAllowed(ticket: D10Ticket | undefined): boolean {
  if (!ticket) return false;
  if (!ready || ticket.bootId !== bootId || ticket.root !== root.toString()) return false;
  for (const [domain, epoch] of Object.entries(ticket.domains)) {
    const current = state(domain as D10Domain);
    if (!current.ready || current.epoch.toString() !== epoch) return false;
    for (const touched of pending.values()) {
      if (touched.has(domain as D10Domain)) return false;
    }
  }
  return true;
}

export function resetD10RegistryForTests(): void {
  domains.clear();
  pending.clear();
  root = 1n;
  ready = true;
  opSeq = 0;
}
