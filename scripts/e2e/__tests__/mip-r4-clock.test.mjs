import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

import { timeJourney } from "../run-mcp-inquiry-performance.mjs";

test("the primary and legal control record their own settlement", async () => {
  const primary = {}, control = {};
  let release;
  const pending = timeJourney(primary, () => new Promise(resolve => { release = resolve; }));
  assert.match(primary.startedAtUtc, ISO_UTC);
  assert.equal(await timeJourney(control, () => 2), 2);
  assert.match(control.endedAtUtc, ISO_UTC);
  assert.equal(primary.endedAtUtc, undefined);
  release(1);
  assert.equal(await pending, 1);
  assert.match(primary.endedAtUtc, ISO_UTC);
});

test("rejection propagates transparently and still records end time", async () => {
  const clock = {};
  const original = new Error("journey failed");

  await assert.rejects(
    timeJourney(clock, async () => {
      await delay(5);
      throw original;
    }),
    (err) => err === original,
  );

  assert.match(clock.startedAtUtc, ISO_UTC);
  assert.match(clock.endedAtUtc, ISO_UTC);
  assert.ok(Date.parse(clock.endedAtUtc) >= Date.parse(clock.startedAtUtc));
});
