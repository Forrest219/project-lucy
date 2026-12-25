import { describe, expect, it } from "vitest";
import { stripCatalogPartitionData, stripPartitionFields } from "../proxy/catalog-partition-projection.js";
import {
  attachD10Ticket,
  beginD10Write,
  d10SendAllowed,
  d10TicketOf,
  finishD10Write,
  pinD10Ticket,
  resetD10RegistryForTests
} from "../proxy/d10-write-registry.js";

describe("D10 catalog strip", () => {
  it("removes all four partition fields and leaves the source otherwise intact", () => {
    const stripped = stripPartitionFields({
      connectionId: "doris-hive-part",
      sourceName: "detail_dt",
      partitionStatus: "partitioned",
      partitionKeys: [{ name: "dt", position: 0, type: "string" }],
      partition_keys: [{ name: "dt" }],
      partition_status: "partitioned"
    });
    expect(stripped).toEqual({ connectionId: "doris-hive-part", sourceName: "detail_dt" });
  });

  it("strips every source and does not reuse the input object", () => {
    const input = {
      connections: ["doris-hive-part"],
      sources: [{ sourceName: "detail_dt", partitionKeys: [{ name: "dt", position: 0, type: "string" }] }]
    };
    const stripped = stripCatalogPartitionData(input) as typeof input;
    expect(stripped).not.toBe(input);
    expect(stripped.sources[0]).not.toHaveProperty("partitionKeys");
    expect(input.sources[0]).toHaveProperty("partitionKeys");
  });
});

describe("D10 write registry", () => {
  it("invalidates a ticket before the write becomes visible and does not revive it after A-B-A", () => {
    resetD10RegistryForTests();
    const ticket = pinD10Ticket(["exposure"]);
    expect(d10SendAllowed(ticket)).toBe(true);
    const op = beginD10Write(["exposure"]);
    expect(d10SendAllowed(ticket)).toBe(false);
    finishD10Write(op);
    expect(d10SendAllowed(ticket)).toBe(false);
    const again = beginD10Write(["exposure"]);
    finishD10Write(again);
    expect(d10SendAllowed(ticket)).toBe(false);
    expect(d10SendAllowed(pinD10Ticket(["exposure"]))).toBe(true);
  });

  it("does not invalidate an unrelated domain", () => {
    resetD10RegistryForTests();
    const ticket = pinD10Ticket(["policy"]);
    const op = beginD10Write(["config"]);
    finishD10Write(op);
    expect(d10SendAllowed(ticket)).toBe(true);
  });

  it("refuses send when the response has no ticket", () => {
    resetD10RegistryForTests();
    const res = {} as import("node:http").ServerResponse;
    expect(d10SendAllowed(d10TicketOf(res))).toBe(false);
    attachD10Ticket(res, pinD10Ticket());
    expect(d10SendAllowed(d10TicketOf(res))).toBe(true);
  });

  it("allows a rebuilt safe response only after the ticket is pinned again", () => {
    resetD10RegistryForTests();
    const res = {} as import("node:http").ServerResponse;
    attachD10Ticket(res);
    const op = beginD10Write(["policy"]);
    finishD10Write(op);
    expect(d10SendAllowed(d10TicketOf(res))).toBe(false);
    attachD10Ticket(res);
    expect(d10SendAllowed(d10TicketOf(res))).toBe(true);
  });
});
