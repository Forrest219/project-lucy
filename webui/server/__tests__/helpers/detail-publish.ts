import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/** Real production capture/CAS/blob producer; only the external activation receipt is a fixture. */
export async function publishDetailFixture(projectRoot: string, ledgers?: Record<string, string>) {
  const { beginPublishConsumptionEvidence, commitPublishConsumptionEvidence } = await import("../../semantic-assets.js");
  const attemptId = `att_${randomUUID()}`;
  const releaseId = `rel_20261204_120000_000_${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const capture = await beginPublishConsumptionEvidence(projectRoot, attemptId, releaseId);
  if (!capture) throw new Error("Fixture consumption capture failed");
  const committed = await commitPublishConsumptionEvidence(projectRoot, attemptId, releaseId, capture);
  if (!committed.advanced) throw new Error("Fixture consumption commit failed");
  const releaseFile = path.join(projectRoot, ".ktx-ui/semantic-asset-releases.json");
  let records: unknown[] = [];
  try { records = JSON.parse(await readFile(releaseFile, "utf8")).records; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  records.push({
    id: releaseId, attemptId, createdAt: new Date().toISOString(), actor: "test", status: "published",
    reindex: { ok: true }, recoveryRequired: false, activationStatus: "confirmed",
    terminalAuditPending: false, semanticExecutionStatus: "confirmed",
    files: Object.entries(capture.files).map(([targetPath, sha256]) => ({ targetPath, sha256 }))
  });
  await writeFile(releaseFile, JSON.stringify({ version: 1, records }));
  const dir = path.join(projectRoot, ".ktx-ui/field-exposure");
  await mkdir(dir, { recursive: true });
  const serving = path.join(dir, "serving-generation.json");
  let previous: Record<string, unknown> = {};
  try { previous = JSON.parse(await readFile(serving, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const generationId = `gen-${releaseId}`;
  await writeFile(serving, JSON.stringify({
    generationId, upstreamExecutionGenerationId: generationId, activatedAt: new Date().toISOString(),
    admissionMode: "OPEN", expectedSetRequired: false,
    semanticDefinitionDigest: capture.digest, indexConsumptionDigest: capture.digest,
    ledgers: ledgers ?? previous.ledgers ?? {}
  }));
  const { resetFieldExposureRuntimeForTests } = await import("../../proxy/field-exposure.js");
  resetFieldExposureRuntimeForTests();
  return { releaseId, capture };
}
