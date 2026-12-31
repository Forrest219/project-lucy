import { readSemanticInstanceId } from "../semantic-instance.js";

interface AuditSource {
  projectRoot: string;
  authoringPolicyGeneration?: string;
  authority?: { authoringGeneration?(): string };
}

/** Capture the deciding snapshot before dispatch. Never create identity during prepare. */
export async function authoringContext({ projectRoot, authority, authoringPolicyGeneration }: AuditSource) {
  try {
    const policyGeneration = authority ? authority.authoringGeneration?.() : authoringPolicyGeneration;
    if (!policyGeneration || !/^.+\+[^+]+$/.test(policyGeneration)) throw new Error("no policy generation");
    return { instance: await readSemanticInstanceId(projectRoot), policyGeneration };
  } catch {
    return { auditUnavailable: true as const };
  }
}
