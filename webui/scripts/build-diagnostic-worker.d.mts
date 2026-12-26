export const DIAGNOSTIC_WORKER_ENTRY: string;
export const DIAGNOSTIC_WORKER_BUNDLE: string;
export const SUPERVISOR_TICK_ENTRY: string;
export const SUPERVISOR_TICK_BUNDLE: string;
export type DiagnosticWorkerBuildResult = {
  outfile: string;
  metaPath: string;
  metafile: {
    inputs: Record<string, { bytes: number; imports: unknown[] }>;
  };
};
export type SupervisorTickBuildResult = {
  outfile: string;
  metafile: {
    inputs: Record<string, { bytes: number; imports: unknown[] }>;
  };
};
export function buildDiagnosticWorker(options?: {
  outfile?: string;
  entryPoint?: string;
}): Promise<DiagnosticWorkerBuildResult>;
export function buildSupervisorTick(options?: {
  outfile?: string;
  entryPoint?: string;
}): Promise<SupervisorTickBuildResult>;
