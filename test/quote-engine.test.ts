import { parseUnits, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { evaluateQuoteCycle, type QuoteLeg } from "../src/quote-engine.js";

const usdt = "0x0000000000000000000000000000000000000001" as Address;
const target = "0x0000000000000000000000000000000000000002" as Address;

function leg(overrides: Partial<QuoteLeg> = {}): QuoteLeg {
  return {
    id: "external",
    provider: "independent-router",
    venue: "external",
    blockNumber: 100n,
    fixedBlock: true,
    tokenIn: usdt,
    tokenOut: target,
    amountIn: parseUnits("100", 18),
    amountOut: parseUnits("10", 18),
    executable: true,
    simulation: "success",
    gasUsd: 0.2,
    protocolFeeUsd: 0.1,
    containsAquaLiquidity: false,
    independenceVerified: true,
    liquiditySources: ["INDEPENDENT_ROUTER"],
    invalidReasons: [],
    calldata: "0x1234",
    calldataPurpose: "execution",
    target,
    ...overrides,
  };
}

describe("same-block independent quote-cycle evaluation", () => {
  it("accepts a proven independent route above both profit thresholds", () => {
    const firstLeg = leg();
    const secondLeg = leg({
      id: "aqua",
      provider: "canonical-aqua-swapvm",
      venue: "aqua",
      tokenIn: target,
      tokenOut: usdt,
      amountIn: firstLeg.amountOut,
      amountOut: parseUnits("105", 18),
      containsAquaLiquidity: true,
    });
    const result = evaluateQuoteCycle({
      id: "cycle",
      direction: "external-to-aqua",
      settlementToken: usdt,
      settlementDecimals: 18,
      firstLeg,
      secondLeg,
      maxInputUsd: 100,
      minNetProfitUsd: 3,
      minProfitBps: 100,
    });
    expect(result.valid).toBe(true);
    expect(result.grossProfitUsd).toBe(5);
    expect(result.totalCostsUsd).toBeCloseTo(0.6);
    expect(result.netProfitUsd).toBeCloseTo(4.4);
  });

  it("rejects an external route that reuses Aqua liquidity", () => {
    const firstLeg = leg({ containsAquaLiquidity: true });
    const secondLeg = leg({
      id: "aqua",
      provider: "canonical-aqua-swapvm",
      venue: "aqua",
      tokenIn: target,
      tokenOut: usdt,
      amountIn: firstLeg.amountOut,
      amountOut: parseUnits("105", 18),
      containsAquaLiquidity: true,
    });
    const result = evaluateQuoteCycle({
      id: "cycle",
      direction: "external-to-aqua",
      settlementToken: usdt,
      settlementDecimals: 18,
      firstLeg,
      secondLeg,
      maxInputUsd: 100,
      minNetProfitUsd: 3,
      minProfitBps: 100,
    });
    expect(result.valid).toBe(false);
    expect(result.invalidReasons).toContain("external route reuses Aqua liquidity and is not an independent arbitrage leg");
  });

  it("rejects different blocks and unproven execution costs", () => {
    const firstLeg = leg();
    delete firstLeg.gasUsd;
    const secondLeg = leg({
      id: "aqua",
      provider: "canonical-aqua-swapvm",
      venue: "aqua",
      blockNumber: 101n,
      tokenIn: target,
      tokenOut: usdt,
      amountIn: firstLeg.amountOut,
      amountOut: parseUnits("105", 18),
      containsAquaLiquidity: true,
    });
    const result = evaluateQuoteCycle({
      id: "cycle",
      direction: "external-to-aqua",
      settlementToken: usdt,
      settlementDecimals: 18,
      firstLeg,
      secondLeg,
      maxInputUsd: 100,
      minNetProfitUsd: 3,
      minProfitBps: 100,
    });
    expect(result.valid).toBe(false);
    expect(result.invalidReasons).toContain("quote legs were not evaluated at the same block");
    expect(result.invalidReasons).toContain("execution costs are not fully proven");
    expect(result.netProfitUsd).toBeUndefined();
  });
});