import { describe, expect, it } from "vitest";
import { evaluateOpportunity } from "../src/evaluator.js";
import { ADDRESSES } from "../src/constants.js";

describe("opportunity evaluator", () => {
  it("never counts a wallet consuming its own liquidity as external profit", () => {
    const result = evaluateOpportunity({
      id: "self",
      blockNumber: 1n,
      maker: ADDRESSES.targetAccount,
      taker: ADDRESSES.targetAccount,
      tokenIn: ADDRESSES.qqqb,
      tokenOut: ADDRESSES.usdt,
      amountIn: 1n,
      expectedAmountOut: 111n,
      executableDepth: 10n,
      target: ADDRESSES.swapVm,
      calldata: "0x1234",
      active: true,
      quoteSucceededOnTwoRpcs: true,
      kycRequirementSatisfied: true,
      requiresKycNft: true,
      inputUsd: 100,
      outputUsd: 111,
      gasUsd: 0.02,
      protocolFeeUsd: 0.17,
      minNetProfitUsd: 1,
      maxInputUsd: 100,
    });
    expect(result.valid).toBe(false);
    expect(result.invalidReasons.join(" ")).toMatch(/maker equals taker/u);
  });

  it("requires a proven executable quote", () => {
    const result = evaluateOpportunity({
      id: "stale",
      blockNumber: 1n,
      maker: ADDRESSES.targetAccount,
      taker: ADDRESSES.oneInchExecutor,
      tokenIn: ADDRESSES.qqqb,
      tokenOut: ADDRESSES.usdt,
      amountIn: 1n,
      expectedAmountOut: 0n,
      executableDepth: 0n,
      target: ADDRESSES.swapVm,
      calldata: "0x",
      active: false,
      quoteSucceededOnTwoRpcs: false,
      kycRequirementSatisfied: false,
      requiresKycNft: true,
      minNetProfitUsd: 1,
      maxInputUsd: 100,
    });
    expect(result.valid).toBe(false);
    expect(result.invalidReasons).toContain("strategy is not active");
  });
});
