/** REQ-0171 §3. A notification is a hint. The authority supplies the content. */
export type PolicyDependencies = Readonly<{
  catalogRev: number;
  sourceMapVersion: string;
  enabledTablesDigest: string;
  rowPolicyTemplateRev: number;
}>;

export type PolicyRevisionNotice = Readonly<{
  operationId: string;
  baseRev: number;
  newRev: number;
  changedRoleIds: readonly string[];
  changedAgentIds: readonly string[];
  deps: PolicyDependencies;
  guardWatermark: number;
}>;

export type ConfirmedPolicyRevision<T> = Readonly<{
  operationId: string;
  rev: number;
  deps: PolicyDependencies;
  guardWatermark: number;
  /** The policy, Token index and guards are prepared together before publication. */
  state: T;
}>;

export type PolicyRevisionAuthority<T> = {
  /** Prepare the next revision with an exact authority receipt and the currently published base. */
  readDelta(current: ConfirmedPolicyRevision<T>, notice: PolicyRevisionNotice): Promise<ConfirmedPolicyRevision<T> | null>;
  /** Return a complete exact revision including all of its active guards and Token revocations. */
  readFull(targetRev: number): Promise<ConfirmedPolicyRevision<T> | null>;
};

export type PolicyRevisionReply =
  | { status: "activated"; operationId: string; rev: number }
  | { status: "duplicate"; currentRev: number }
  | { status: "unavailable"; currentRev: number };

function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function identifierList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 20_000 &&
    [...value].every(identifier) && new Set(value).size === value.length;
}

function dependencies(value: unknown): value is PolicyDependencies {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PolicyDependencies>;
  return revision(candidate.catalogRev) && revision(candidate.rowPolicyTemplateRev) &&
    identifier(candidate.sourceMapVersion) && identifier(candidate.enabledTablesDigest);
}

function copyNotice(value: unknown): PolicyRevisionNotice | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Partial<PolicyRevisionNotice>;
  if (!identifier(data.operationId) || !revision(data.baseRev) || !revision(data.newRev) || data.newRev !== data.baseRev + 1 ||
      !dependencies(data.deps) || !revision(data.guardWatermark) ||
      !identifierList(data.changedRoleIds) || !identifierList(data.changedAgentIds)) return null;
  return Object.freeze({
    operationId: data.operationId,
    baseRev: data.baseRev,
    newRev: data.newRev,
    changedRoleIds: Object.freeze([...data.changedRoleIds]),
    changedAgentIds: Object.freeze([...data.changedAgentIds]),
    deps: Object.freeze({ ...data.deps }),
    guardWatermark: data.guardWatermark
  });
}

function matchesNotice<T>(
  candidate: ConfirmedPolicyRevision<T> | null,
  notice: PolicyRevisionNotice,
  current: ConfirmedPolicyRevision<T>
): candidate is ConfirmedPolicyRevision<T> {
  if (!candidate || candidate.rev !== notice.newRev || candidate.operationId !== notice.operationId ||
      candidate.state == null || !dependencies(candidate.deps)) return false;
  const { deps, guardWatermark } = candidate;
  if (deps.catalogRev === current.deps.catalogRev &&
      (deps.sourceMapVersion !== current.deps.sourceMapVersion || deps.enabledTablesDigest !== current.deps.enabledTablesDigest)) {
    return false;
  }
  return guardWatermark === notice.guardWatermark && guardWatermark >= current.guardWatermark &&
    deps.catalogRev === notice.deps.catalogRev && deps.catalogRev >= current.deps.catalogRev &&
    deps.rowPolicyTemplateRev === notice.deps.rowPolicyTemplateRev &&
    deps.rowPolicyTemplateRev >= current.deps.rowPolicyTemplateRev &&
    deps.sourceMapVersion === notice.deps.sourceMapVersion &&
    deps.enabledTablesDigest === notice.deps.enabledTablesDigest;
}

function pinRevision<T>(value: ConfirmedPolicyRevision<T>): ConfirmedPolicyRevision<T> {
  return Object.freeze({ ...value, deps: Object.freeze({ ...value.deps }) });
}

export function createPolicyRevisionSync<T>(
  initial: ConfirmedPolicyRevision<T>,
  authority: PolicyRevisionAuthority<T>,
  publish?: (next: ConfirmedPolicyRevision<T>) => boolean
) {
  if (!identifier(initial.operationId) || !revision(initial.rev) || !revision(initial.guardWatermark) ||
      !dependencies(initial.deps) || initial.state == null) {
    throw new Error("unconfirmed_initial_policy_revision");
  }
  let current = pinRevision(initial);
  let tail = Promise.resolve();
  let closed = false;

  const unavailable = (): PolicyRevisionReply => ({ status: "unavailable", currentRev: current.rev });
  async function apply(notice: PolicyRevisionNotice, signal?: AbortSignal): Promise<PolicyRevisionReply> {
    if (closed || signal?.aborted) return unavailable();
    if (notice.newRev <= current.rev) return { status: "duplicate", currentRev: current.rev };
    let next: ConfirmedPolicyRevision<T> | null = null;
    try {
      if (notice.baseRev === current.rev) {
        next = await authority.readDelta(current, notice);
      }
      if (closed || signal?.aborted) return unavailable();
      if (!matchesNotice(next, notice, current)) {
        next = await authority.readFull(notice.newRev);
      }
      if (closed || signal?.aborted || !matchesNotice(next, notice, current)) return unavailable();
      const pinned = pinRevision(next);
      if (publish && !publish(pinned)) return unavailable();
      current = pinned;
      return { status: "activated", operationId: current.operationId, rev: current.rev };
    } catch {
      return unavailable();
    }
  }

  return {
    snapshot: () => current,
    advance(value: unknown, signal?: AbortSignal): Promise<PolicyRevisionReply> {
      const notice = copyNotice(value);
      if (closed || signal?.aborted || !notice) return Promise.resolve(unavailable());
      const result = tail.then(() => apply(notice, signal));
      tail = result.then(() => undefined);
      return result;
    },
    close() { closed = true; }
  };
}
