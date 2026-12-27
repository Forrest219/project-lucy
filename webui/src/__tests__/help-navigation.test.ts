import { describe, expect, it } from "vitest";
import { readHelpNav } from "../../server/help-pages";
import { helpTarget } from "../lib/helpNavigation";

describe("handbook routing", () => {
  it("resolves the shipped pages, headings and aliases without inherited properties", async () => {
    const nav = await readHelpNav();
    for (const [id, target] of Object.entries(nav.sectionToPage)) {
      expect(helpTarget(nav, id)).toEqual(target);
    }
    for (const [alias, id] of Object.entries(nav.legacySectionMap)) {
      expect(helpTarget(nav, alias)).toEqual(nav.sectionToPage[id]);
      expect(helpTarget(nav, alias)).toBeTruthy();
    }
    for (const id of ["tools", "__proto__", "toString", "constructor", "absent"]) {
      expect(helpTarget(nav, id)).toBeUndefined();
    }
  });
});
