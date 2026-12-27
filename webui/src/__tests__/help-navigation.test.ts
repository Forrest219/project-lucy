import { describe, expect, it } from "vitest";
import { recommendations } from "../pages/help/HelpHomePortal";
import { readHelpNav, readHelpPage } from "../../server/help-pages";
import { helpTarget } from "../lib/helpNavigation";

describe("handbook routing", () => {
  it("resolves handbook links and offers two distinct destinations beyond pagination", async () => {
    const nav = await readHelpNav();
    for (const item of nav.groups.flatMap(group => group.items)) {
      const page = await readHelpPage(item.id);
      const next = recommendations(nav, page).map(row => row.id);
      expect(new Set(next).size).toBe(2);
      for (const id of next) expect([page.id, page.prev?.id, page.next?.id]).not.toContain(id);
      for (const [, anchor] of page.markdown.matchAll(/\]\(#([^)]*)\)/g)) {
        expect(helpTarget(nav, anchor), item.id + "#" + anchor).toBeDefined();
      }
    }
  });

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
