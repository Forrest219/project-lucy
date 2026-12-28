// Dedicated P1-79 identities for the isolated formal fixture only. The normal
// C20/C50 and P1-54 users keep their own credentials and grants.
import { createHash } from "node:crypto";
import { stringify } from "yaml";

export const pressureIdentities = [
  { id: "uat_compat_chain_a", role: "uat_chain_role_a", uses: "QB-LONG-04", key: "COMPAT_TOKEN_CHAIN_A" },
  { id: "uat_compat_chain_b", role: "uat_chain_role_b", uses: "QB-LONG-05", key: "COMPAT_TOKEN_CHAIN_B" }
];

const roles = Object.fromEntries(pressureIdentities.map(({ id, role }) => [role, {
  allow: {
    connections: ["demo-mysql"],
    tableSelectors: [{
      connection: "demo-mysql", schema: "dataforai",
      names: id === "uat_compat_chain_a" ? ["superstore_orders"] : ["superstore_orders", "superstore_people"]
    }],
    tools: ["lucy_begin_question", "lucy_continue_question", "lucy_catalog",
      "lucy_query", "lucy_read_source", "lucy_explain_query", "connection_list"]
  }
}]));

const pressureBlock = stringify(roles).trimEnd().replace(/^/gm, "  ") + "\n";

export function installPressureRoles(access, enabled) {
  const clean = access.replaceAll(pressureBlock, "");
  if (!enabled) return clean;
  if (!/^roles:[ \t]*$/m.test(clean) || /^  uat_chain_role_[ab]:/m.test(clean)) {
    throw new Error("missing roles section or conflicting P1-79 role");
  }
  return clean.replace(/^roles:[ \t]*\n/m, "roles:\n" + pressureBlock);
}

export function isPressureProject(project) {
  return /^lucy-mip-(?:uat|formal[a-z0-9-]+)$/.test(project ?? "");
}

export function requiresPressureFixtures({ lite, trigger, project }) {
  if (lite || !["nightly", "release", "upgrade-pre", "upgrade-post"].includes(trigger)) return false;
  if (!isPressureProject(project)) {
    throw new Error("formal P1-79 fixtures require a dedicated MIP Compose project");
  }
  return true;
}

// P1-26 is a *source-wide* field exposure, not per-role masking. Keep the
// physical column and schema intact. This fixture is not a differential ACL
// test. Refuse to overwrite a published generation owned by another suite.
export function pressureExposure() {
  const source = { connectionId: "demo-mysql", schema: "dataforai", sourceName: "superstore_orders" };
  const activatedAt = new Date().toISOString();
  const ledger = stringify({ version: 1, source, excluded_columns: ["customer_name"], updated_at: activatedAt });
  const hash = value => "sha256:" + createHash("sha256").update(value).digest("hex");
  const generationId = "gen-mip-p179-orders-v1";
  return {
    "serving-generation.json": {
      generationId, upstreamExecutionGenerationId: generationId, activatedAt, admissionMode: "OPEN",
      expectedSetRequired: true, semanticDefinitionDigest: hash(ledger),
      indexConsumptionDigest: hash(JSON.stringify(source)),
      ledgers: { [Object.values(source).join("\0")]: ledger }
    },
    "expected-ledgers.json": { schemaVersion: 1, generationId, expectedSetRequired: true, sources: [source] }
  };
}

// Executed by Node inside an already project-checked isolated UAT container,
// immediately before the same service restart as the access.yaml seed.
// Restore only our own files if the named volume is reused for a lite run.
export function configureExposure(fs, dir, documents, enabled) {
  const paths = Object.entries(documents).map(([name, value]) => [dir + "/" + name, value]);
  const prior = paths.map(([file]) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
  const owned = prior.map((doc, i) => doc?.generationId === paths[i][1].generationId);
  if (!enabled && !owned.some(Boolean)) return;
  if (prior.some((doc, i) => doc && !owned[i])) {
    throw new Error("unmanaged exposure generation in the isolated stack");
  }
  if (!enabled) {
    for (const [file] of paths) fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, value] of paths) {
    fs.writeFileSync(file + ".mip-tmp", JSON.stringify(value) + "\n", { mode: 0o600 });
    fs.renameSync(file + ".mip-tmp", file);
  }
}
