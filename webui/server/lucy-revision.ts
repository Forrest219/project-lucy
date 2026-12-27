import { resolveLucyIdentity, type LucyIdentityOptions } from "./lucy-version.js";

export type LucyBuildRevision = {
  gitSha: string;
  gitDirty: boolean;
};

let cached: LucyBuildRevision | undefined;

/** Process-lifetime identity. A later LUCY_GIT_SHA env change cannot replace it. */
export function loadRuntimeRevision(options?: LucyIdentityOptions): LucyBuildRevision {
  if (options) {
    const identity = resolveLucyIdentity(options);
    return { gitSha: identity.gitSha, gitDirty: identity.gitDirty };
  }
  if (!cached) {
    const identity = resolveLucyIdentity();
    cached = { gitSha: identity.gitSha, gitDirty: identity.gitDirty };
  }
  return cached;
}
