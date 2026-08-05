import { describe, expect, it } from "vitest";
import { isMonitoredPair, monitoredSymbols } from "../src/aqua-scanner.js";
import { ADDRESSES, ANCHOR_TOKENS, TARGET_TOKENS } from "../src/constants.js";
import type { Address } from "viem";

const unknown = "0x0000000000000000000000000000000000000001" as Address;

describe("multi-token monitoring universe", () => {
  it("accepts target/anchor and target/target pairs", () => {
    expect(isMonitoredPair([ADDRESSES.qqqb, ADDRESSES.usdt])).toBe(true);
    expect(isMonitoredPair([TARGET_TOKENS[2].address, ADDRESSES.oneInch])).toBe(true);
    expect(isMonitoredPair([TARGET_TOKENS[4].address, ANCHOR_TOKENS[1].address])).toBe(true);
  });

  it("rejects anchor-only pairs and unknown assets", () => {
    expect(isMonitoredPair(ANCHOR_TOKENS.map((token) => token.address))).toBe(false);
    expect(isMonitoredPair([ADDRESSES.qqqb, unknown])).toBe(false);
  });

  it("reports symbols without duplicate token entries", () => {
    expect(monitoredSymbols([ADDRESSES.qqqb, ADDRESSES.usdt, ADDRESSES.qqqb])).toEqual(["QQQB", "USDT"]);
  });
});