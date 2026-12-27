export type LucyBuildRevision = {
  gitSha: string;
  gitDirty: boolean;
};

export function loadRuntimeRevision(options?: {
  stampPath?: string;
  repoRoot?: string;
}): LucyBuildRevision;

export function loadClientRevision(options?: {
  stampPath?: string;
  repoRoot?: string;
}): LucyBuildRevision;

export type BuildFiles = {
  state: "present";
  versionRaw: string | null;
  revisionRaw: string | null;
  infoRaw: string | null;
};
export function readBuildFiles(dir?: string): BuildFiles | { state: "missing" | "shadowed" };
