import {
  decodeFunctionData,
  encodeAbiParameters,
  getAddress,
  zeroAddress,
  zeroHash,
  type Address,
} from "viem";
import { describe, expect, it } from "vitest";
import { buildAquaQuoteCalldata, EXACT_IN_TAKER_TRAITS } from "../src/aqua-quoter.js";
import { deployedSwapVmAbi } from "../src/contracts.js";
import type { StrategyRecord } from "../src/types.js";

const tokenA = "0x0000000000000000000000000000000000000001" as Address;
const tokenB = "0x0000000000000000000000000000000000000002" as Address;

function strategyRecord(): StrategyRecord {
  const strategy = encodeAbiParameters([{
    type: "tuple",
    components: [
      { name: "maker", type: "address" },
      { name: "traits", type: "uint256" },
      { name: "data", type: "bytes" },
    ],
  }], [{
    maker: zeroAddress,
    traits: 7n,
    data: "0x1234",
  }]);
  return {
    id: "strategy",
    detectedAt: new Date(0).toISOString(),
    blockNumber: 1n,
    blockHash: zeroHash,
    transactionHash: zeroHash,
    logIndex: 0,
    confirmations: 5,
    status: "active",
    maker: zeroAddress,
    app: zeroAddress,
    strategyHash: zeroHash,
    strategy,
    initialTokens: [tokenA, tokenB],
  };
}

describe("canonical Aqua quote calldata", () => {
  it("encodes the exact-in deployed SwapVM quote shape", () => {
    const calldata = buildAquaQuoteCalldata(strategyRecord(), tokenA, tokenB, 25n);
    const decoded = decodeFunctionData({ abi: deployedSwapVmAbi, data: calldata });
    expect(decoded.functionName).toBe("quote");
    const args = decoded.args;
    expect(args?.[0]).toEqual({ maker: zeroAddress, traits: 7n, data: "0x1234" });
    expect(args?.[1]).toBe(getAddress(tokenA));
    expect(args?.[2]).toBe(getAddress(tokenB));
    expect(args?.[3]).toBe(25n);
    expect(args?.[4]).toBe(EXACT_IN_TAKER_TRAITS);
  });
});