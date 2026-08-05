import { describe, expect, it } from "vitest";
import { decodeProgram } from "../src/aqua.js";
import { ADDRESSES, QQQB_PROGRAM } from "../src/constants.js";

describe("SwapVM program decoder", () => {
  it("decodes the historical QQQB strategy without guessing opcode boundaries", () => {
    const instructions = decodeProgram(QQQB_PROGRAM);
    expect(instructions.map((item) => item.opcode)).toEqual([33, 28, 18, 21, 17, 20]);
    expect(String(instructions[0]?.decoded?.requiredBalanceToken).toLowerCase()).toBe(ADDRESSES.kycNft);
    expect(instructions[1]?.decoded?.feePercent).toBeCloseTo(0.1666667, 7);
    expect(String(instructions[1]?.decoded?.recipient).toLowerCase()).toBe(ADDRESSES.aquaFeeRecipient);
    expect(instructions[3]?.decoded?.feePercent).toBe(1);
    expect(instructions[4]?.name).toBe("xycSwap");
  });

  it("rejects truncated bytecode", () => {
    expect(() => decodeProgram("0x2114aa")).toThrow(/exceeds program/u);
  });
});
