/**
 * CAC-11. Call from a foreground Playwright run after each transition, before
 * dismissing any confirmation. Supply only synthetic public labels. Never read
 * credential text, page HTML, clipboard content, or persist a screenshot.
 */
import assert from "node:assert/strict";

export async function verifyCredentialTerms(page, stage, { agentId, agentName, label, roleId } = {}) {
  const checks = [];
  const protectedElement = async (name, locator) => {
    await locator.waitFor({ state: "visible" });
    assert(await locator.evaluate(element =>
      element.closest("[translate]")?.matches('.notranslate[translate="no"]') === true
    ), "missing translation protection for " + name);
    checks.push(name);
  };
  const text = (root, value) => {
    assert(typeof value === "string" && value.length > 0, "missing fixture label");
    return root.getByText(value, { exact: true });
  };
  const title = page.locator("h1.pl-page-header-title");
  switch (stage) {
    case "roster": {
      const row = page.getByTestId("agent-row-" + agentId);
      await protectedElement("name", text(row, agentName));
      await protectedElement("id", text(row, agentId));
      break;
    }
    case "agent":
      await protectedElement("name", text(title, agentName));
      await protectedElement("id", text(page, agentId));
      await protectedElement("tab", text(page.getByRole("tab", { name: "Token", exact: true }), "Token"));
      await protectedElement("role", text(page.getByTestId("agent-role-field"), roleId).first());
      break;
    case "issue":
      await protectedElement("id", text(title, agentId));
      await protectedElement("term", text(title, "Token"));
      await protectedElement("label input", page.getByLabel("Token 标签", { exact: true }));
      break;
    case "issued": {
      await protectedElement("credential", page.getByTestId("plaintext-token"));
      await protectedElement("term", text(title, "Token"));
      await protectedElement("id", text(page, agentId));
      await protectedElement("label", text(page, label));
      const note = page.getByTestId("token-handoff-next");
      await note.waitFor({ state: "visible" });
      assert(await note.evaluate(el => /已签发.*确认领取.*首次问数.*接入成功/.test(el.innerText)),
        "handoff guidance incomplete");
      checks.push("handoff");
      break;
    }
    case "inventory": {
      const row = page.getByTestId("token-row-" + label).filter({ has: text(page, agentId) });
      await protectedElement("label", text(row, label));
      await protectedElement("agent name", text(row, agentName));
      await protectedElement("agent id", text(row, agentId));
      break;
    }
    case "renew":
      await protectedElement("label", text(page.getByTestId("renew-token-dialog"), label));
      break;
    case "revoke":
      await protectedElement("label", page.getByRole("button", { name: "确认撤销 " + label, exact: true }));
      break;
    case "revoke-inventory":
      await protectedElement("title", page.getByTestId("revoke-token-dialog").getByRole("heading"));
      break;
    default:
      throw Error("unknown credential stage");
  }
  assert(await page.evaluate(() => document.visibilityState === "visible" && document.hasFocus()),
    "foreground required");
  return { stage, checks };
}
