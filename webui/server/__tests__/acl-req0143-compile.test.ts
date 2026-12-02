import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCESS_WRITE_PREPARATION_LIMIT_CODE,
  CANDIDATE_MEMORY_BUDGET_BYTES,
  resetAuthorizationWriteLivenessForTests
} from "../runtime/authorization-write-liveness.js";

let projectRoot = "";
let previousRoot: string | undefined;

const ROLES = `roles:
  shared:
    description: shared role
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
`;

const SCHEMA = `tables:
  fin_ledger:
    table: fin.fin_ledger
`;

function accessYaml(usersBlock: string): string {
  return `${ROLES}users:
${usersBlock}
defaults:
  deny_tools: []
`;
}

async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "awl-req0143-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(
    path.join(root, "ktx.yaml"),
    `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`,
    "utf8"
  );
  await writeFile(path.join(root, "webui", "config", "access.yaml"), yaml, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), SCHEMA, "utf8");
  return root;
}

beforeEach(() => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  process.env.LUCY_CONTENT_ROOT = ".";
  resetAuthorizationWriteLivenessForTests();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (projectRoot) await rm(projectRoot, { recursive: true, force: true });
  projectRoot = "";
});

async function loadAcl() {
  vi.resetModules();
  return import("../proxy/acl.js");
}

describe("REQ-0143 compile dedupe and candidate prep", () => {
  it("compiles each role once when many agents share it", async () => {
    const users = Array.from({ length: 6 }, (_, index) => `  - id: agent_${index}
    name: Agent ${index}
    enabled: true
    role: shared
    tokens: []`).join("\n");
    projectRoot = await makeProject(accessYaml(users));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    await acl.commitEffectivePolicy();
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(1);
  });

  it("prepareAccessCandidateOutsideLock stores role artifacts and enforces memory budget", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const liveness = await import("../runtime/authorization-write-liveness.js");
    liveness.reserveCandidateTicket("op-awl", 0);
    const prepared = await acl.prepareAccessCandidateOutsideLock({
      operationId: "op-awl",
      projectRoot,
      roleId: "shared"
    });
    expect(prepared).toEqual({ ok: true });
    const candidate = liveness.currentCandidate();
    expect(candidate?.operationId).toBe("op-awl");
    expect(candidate?.artifacts.some((item) => item.roleId === "shared")).toBe(true);

    const compiled = acl.policyRoleCompileInvocationsForTests();
    const preview = () => liveness.withAccessWriteCandidate("op-awl", () => acl.previewRolePermissionsForAdmin("shared"));
    expect((await preview()).ok).toBe(true);
    expect(acl.policyRoleCompileInvocationsForTests()).toBe(compiled);
    await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`).replace("deny_tools: []", "deny_tools: [lucy_catalog]"));
    await expect(preview()).rejects.toBeInstanceOf(liveness.AccessWriteCandidateChangedError);

    const over = liveness.storeCandidate({
      operationId: "op-awl",
      fingerprint: candidate!.fingerprint,
      memory: {
        capabilityEntries: 1,
        indexBytes: 1,
        bufferBytes: 1,
        estimatedBytes: CANDIDATE_MEMORY_BUDGET_BYTES + 1
      }
    });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.refusal.body.error.code).toBe(ACCESS_WRITE_PREPARATION_LIMIT_CODE);
    }
  });

  it("returns policy_runtime_preparing when listening without confirmed policy", async () => {
    projectRoot = await makeProject(accessYaml(`  - id: solo
    name: Solo
    enabled: true
    role: shared
    tokens: []`));
    process.env.KTX_PROJECT_ROOT = projectRoot;
    const acl = await loadAcl();
    const warmup = await import("../proxy/policy-warmup.js");
    warmup.setWebUiListeningForPolicy(true);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => {
      clock += 200;
      return clock;
    });
    const outcome = await acl.acquirePolicyRuntimeForQueryForTests();
    vi.mocked(performance.now).mockRestore();
    expect(outcome).toBe("policy_runtime_preparing");
  });
});
