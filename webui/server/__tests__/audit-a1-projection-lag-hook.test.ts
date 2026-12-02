import { afterEach, describe, expect, it } from "vitest";
import { forcedUatProjectionLag } from "../admin/audit";

describe("REQ-0127 UAT projection lag hook", () => {
  const prev = process.env.LUCY_WEBUI_TEST_PROFILE;

  afterEach(() => {
    if (prev === undefined) delete process.env.LUCY_WEBUI_TEST_PROFILE;
    else process.env.LUCY_WEBUI_TEST_PROFILE = prev;
  });

  it("ignores the header unless the lab test profile is on", () => {
    delete process.env.LUCY_WEBUI_TEST_PROFILE;
    expect(forcedUatProjectionLag({ "x-lucy-uat-projection-lag": "3" })).toBe(0);
  });

  it("returns a bounded positive lag only for the test profile", () => {
    process.env.LUCY_WEBUI_TEST_PROFILE = "1";
    expect(forcedUatProjectionLag({ "x-lucy-uat-projection-lag": "2" })).toBe(2);
    expect(forcedUatProjectionLag({ "x-lucy-uat-projection-lag": "0" })).toBe(0);
    expect(forcedUatProjectionLag({ "x-lucy-uat-projection-lag": "999" })).toBe(60);
    expect(forcedUatProjectionLag({})).toBe(0);
  });
});
