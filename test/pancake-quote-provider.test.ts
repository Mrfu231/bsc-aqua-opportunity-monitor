import { zeroAddress, zeroHash, type Address } from "viem";
import { describe, expect, it } from "vitest";
import {
  PANCAKE_SMART_ROUTER,
  PancakeSmartRouterProvider,
  pinEthCallPayloadToBlock,
  type PancakeEndpointQuote,
} from "../src/pancake-quote-provider.js";
import type { ExternalQuoteRequest } from "../src/quote-engine.js";

const tokenIn = "0x0000000000000000000000000000000000000001" as Address;
const tokenOut = "0x0000000000000000000000000000000000000002" as Address;

const request: ExternalQuoteRequest = {
  blockNumber: 123n,
  tokenIn,
  tokenOut,
  amountIn: 25n,
  excludedProtocols: ["AQUA"],
};

describe("Pancake RPC block pinning", () => {
  it("replaces latest eth_call tags without changing other RPC methods", () => {
    const payload = [
      { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: zeroAddress }, "latest"] },
      { jsonrpc: "2.0", id: 2, method: "eth_blockNumber", params: [] },
    ];
    expect(pinEthCallPayloadToBlock(payload, "0x7b")).toEqual([
      { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: zeroAddress }, "0x7b"] },
      payload[1],
    ]);
  });

  it("rejects an explicitly different eth_call block", () => {
    const payload = { method: "eth_call", params: [{ to: zeroAddress }, "0x7a"] };
    expect(() => pinEthCallPayloadToBlock(payload, "0x7b")).toThrow(/expected 0x7b/u);
  });
});

function endpointQuote(endpoint: string, amountOut = 30n): PancakeEndpointQuote {
  return {
    endpoint,
    blockHash: zeroHash,
    amountOut,
    calldata: "0x1234",
    target: PANCAKE_SMART_ROUTER,
    gasEstimate: 150_000n,
    gasUsd: 0.01,
    nativeTokenUsd: 600,
    routeFingerprint: "pancake-v3-route",
    liquiditySources: ["PANCAKESWAP_V3"],
  };
}

describe("Pancake Smart Router quote agreement", () => {
  it("accepts two identical pinned quotes with Pancake-only provenance", async () => {
    const provider = new PancakeSmartRouterProvider({
      endpoints: ["rpc-a", "rpc-b"],
      recipient: zeroAddress,
      maxGasGwei: 3,
      endpointQuoter: (endpoint) => Promise.resolve(endpointQuote(endpoint)),
    });
    const quote = await provider.quote(request);
    expect(quote.amountOut).toBe(30n);
    expect(quote.containsAquaLiquidity).toBe(false);
    expect(quote.independenceVerified).toBe(true);
    expect(quote.liquiditySources).toEqual(["PANCAKESWAP_V3"]);
    expect(quote.simulation).toBe("not-run");
    expect(quote.evidence?.observations).toHaveLength(2);
  });

  it("rejects RPC route or amount disagreement", async () => {
    const provider = new PancakeSmartRouterProvider({
      endpoints: ["rpc-a", "rpc-b"],
      recipient: zeroAddress,
      maxGasGwei: 3,
      endpointQuoter: (endpoint) => Promise.resolve(endpointQuote(endpoint, endpoint === "rpc-a" ? 30n : 31n)),
    });
    await expect(provider.quote(request)).rejects.toThrow(/RPC disagreement/u);
  });

  it("requires Aqua exclusion to be explicit", async () => {
    const provider = new PancakeSmartRouterProvider({
      endpoints: ["rpc-a", "rpc-b"],
      recipient: zeroAddress,
      maxGasGwei: 3,
      endpointQuoter: (endpoint) => Promise.resolve(endpointQuote(endpoint)),
    });
    await expect(provider.quote({ ...request, excludedProtocols: [] })).rejects.toThrow(/exclude Aqua/u);
  });
});
