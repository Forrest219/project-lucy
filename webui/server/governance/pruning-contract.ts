// REQ-0199. Both transports normalize the physical table identity before dispatch.
export interface TableScope {
  connectionId: string;
  schema: string;
  sourceName: string;
}

export interface ExposureEdit extends TableScope {
  mode: "patch" | "replace";
  exclude?: string[];
  include?: string[];
  excludedColumns?: string[];
  expectedRevision?: string;
}

export interface DraftRequest {
  targets: ExposureEdit[];
  dryRun?: boolean;
  idempotencyKey?: string;
}

export interface GovernanceContext {
  projectRoot: string;
  actor: string;
  /** Re-read the actor and verify a complete grant for each target under the write lock. */
  authorize(connections: string[]): Promise<void>;
}

export class GovernanceError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly conflicts?: unknown[]
  ) {
    super(message);
    this.name = "GovernanceError";
  }
}
