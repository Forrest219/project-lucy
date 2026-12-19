import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  caliberScopeKey,
  caliberSessionPath,
  committedCaliberSession,
  inactiveCaliberSession,
  journeyPath,
  journeyScopeKey,
  setGlobalDenyTools,
  setUserEnabled,
  setUserEvalMark,
  setUserRole,
  setUserWorkloadClass,
  sha256Hex,
  upsertRole,
  upsertUser,
  writePublishedCaliberBinding
} from "../iqc-fixture-control.mjs";
import { IQC_IDENTITY_PROVISION } from "../iqc-fixtures.mjs";

describe("REQ-0218 IQC-v043 fixture control", () => {
  it("keeps the identity matrix explicit for browse, unbound and unknown fixtures", () => {
    const byLabel = Object.fromEntries(IQC_IDENTITY_PROVISION.map((entry) => [entry.label, entry]));
    assert.equal(byLabel["ID-B"].role, null);
    assert.deepEqual(byLabel["ID-B"].legacyAllow.tools, ["lucy_catalog", "wiki_search"]);
    assert.deepEqual(byLabel["ID-B"].legacyAllow.tables, ["*"]);
    assert.equal(byLabel["ID-N"].role, null);
    assert.equal(byLabel["ID-N"].expectUnbound, true);
    assert.deepEqual(byLabel["ID-N"].legacyAllow.tools, ["wiki_search"]);
    assert.equal(byLabel["ID-U"].role, "iqc_v043_full");
    assert.equal(byLabel["ID-U"].unknownParticipation, true);
  });

  it("builds stable caliber and journey scope keys and paths", () => {
    assert.equal(caliberScopeKey("agent-a", "sid-1"), "cb:agent-a:sid-1");
    assert.equal(caliberScopeKey("agent-a", null), "cb:agent-a:-");
    assert.equal(journeyScopeKey("agent-a", "sid-1"), "sag:agent-a:sid-1");
    assert.equal(journeyScopeKey("agent-a", ""), "sag:agent-a:-");
    assert.match(caliberSessionPath("cb:agent-a:sid-1"), /\/\.ktx-ui\/caliber-binding\/sessions\/session-[a-f0-9]{32}\.json$/);
    assert.match(journeyPath("sag:agent-a:sid-1"), /\/\.ktx-ui\/source-ambiguity\/journeys\/journey-[a-f0-9]{32}\.json$/);
    assert.notEqual(caliberSessionPath("cb:agent-a:sid-1"), caliberSessionPath("cb:agent-a:sid-2"));
  });

  it("merges roles/users and keeps deny_tools deterministic", () => {
    const config = { roles: { full: { allow: { tools: ["lucy_query"] } } }, users: [] };
    upsertRole(config, "browse", { allow: { tools: ["lucy_catalog", "wiki_search"] } });
    assert.deepEqual(Object.keys(config.roles), ["full", "browse"]);

    upsertUser(config, { id: "id-a", name: "A", tokens: [] });
    upsertUser(config, { id: "id-b", name: "B", tokens: [] });
    assert.equal(config.users.length, 2);
    upsertUser(config, { id: "id-a", name: "A2", tokens: [] });
    assert.equal(config.users.length, 2);
    assert.equal(config.users[0].name, "A2");

    setGlobalDenyTools(config, ["lucy_begin_question", " lucy_begin_question ", ""]);
    assert.deepEqual(config.defaults.deny_tools, ["lucy_begin_question"]);
  });

  it("mutates user role, enabled, workload and eval mark without touching other users", () => {
    const config = {
      users: [
        { id: "id-a", enabled: true, role: "full", tokens: [{ label: "a" }] },
        { id: "id-b", enabled: true, role: "full", tokens: [{ label: "b" }] }
      ]
    };
    assert.equal(setUserEnabled(config, "id-a", false)?.enabled, false);
    assert.equal(config.users[1].enabled, true);
    assert.equal(setUserRole(config, "id-b", null)?.role, undefined);
    assert.equal(config.users[1].role, undefined);
    assert.equal(setUserWorkloadClass(config, "id-a", "integration")?.workloadClass, "integration");
    setUserWorkloadClass(config, "id-a", "interactive");
    assert.equal(config.users[0].workloadClass, undefined);
    setUserEvalMark(config, "id-a", true);
    assert.equal(config.users[0].tokens[0].eval_mark, true);
    setUserEvalMark(config, "id-a", false);
    assert.equal(config.users[0].tokens[0].eval_mark, undefined);
  });

  it("builds committed and inactive binding sessions with the contract fields", () => {
    const committed = committedCaliberSession({ scopeKey: "cb:agent-a:sid-1" });
    assert.equal(committed.scopeKey, "cb:agent-a:sid-1");
    assert.equal(committed.current.commitPhase, "committed");
    assert.equal(committed.current.bindingId, "iqc_v043_binding");
    assert.ok(committed.current.boundKey);
    assert.ok(committed.current.caliberSnapshot);
    assert.equal(committed.historyComplete, true);

    const inactive = inactiveCaliberSession({ scopeKey: "cb:agent-a:sid-1" });
    assert.equal(inactive.current.commitPhase, "committed");
    assert.equal(inactive.current.bindingId, null);
    assert.equal(inactive.current.boundKey, null);
    assert.equal(inactive.current.caliberSnapshot, null);
  });

  it("requires an explicit source map version before writing a published binding", () => {
    assert.throws(() => writePublishedCaliberBinding({}, {}), /sourceMapVersion_required/);
    assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
