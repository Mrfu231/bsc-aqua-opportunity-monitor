import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  toHex,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { deployedSwapVmAbi } from "./contracts.js";
import { AQUA_DEPLOYMENTS } from "./constants.js";
import type { QuoteLeg } from "./quote-engine.js";
import type { RpcPool } from "./rpc.js";
import type { RpcObservation, StrategyRecord } from "./types.js";

const rawOrderParameter = [{
  type: "tuple",
  components: [
    { name: "maker", type: "address" },
    { name: "traits", type: "uint256" },
    { name: "data", type: "bytes" },
  ],
}] as const;

// Canonical deployed SwapVM exact-in traits, reconstructed from successful BSC
// calls and retained byte-for-byte so quote and later simulation use one shape.
export const EXACT_IN_TAKER_TRAITS = "0x00000000000000000000000000000000000000000041" as Hex;

export interface AquaQuoteResult {
  leg: QuoteLeg;
  origin: Address;
  returnedAmountIn: bigint;
  orderHash: Hash;
  observations: RpcObservation<Hex>[];
}

function supportsPair(record: StrategyRecord, tokenIn: Address, tokenOut: Address): boolean {
  const tokens = record.initialTokens ?? (record.order === undefined ? [] : [record.order.tokenA, record.order.tokenB]);
  const normalized = new Set(tokens.map((token) => token.toLowerCase()));
  return normalized.has(tokenIn.toLowerCase()) && normalized.has(tokenOut.toLowerCase());
}

export function buildAquaQuoteCalldata(
  record: StrategyRecord,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
): Hex {
  if (record.strategy === "0x") throw new Error(`Strategy ${record.strategyHash} has no encoded order`);
  const [order] = decodeAbiParameters(rawOrderParameter, record.strategy);
  return encodeFunctionData({
    abi: deployedSwapVmAbi,
    functionName: "quote",
    args: [order, tokenIn, tokenOut, amountIn, EXACT_IN_TAKER_TRAITS],
  });
}

export async function quoteAquaStrategy(
  rpc: RpcPool,
  record: StrategyRecord,
  tokenIn: Address,
  tokenOut: Address,
  amountIn: bigint,
  origin: Address,
  blockNumber: bigint,
): Promise<AquaQuoteResult> {
  const deployment = AQUA_DEPLOYMENTS[0];
  if (deployment === undefined) throw new Error("Canonical Aqua deployment is not configured");
  if (record.app.toLowerCase() !== deployment.swapVm.toLowerCase()) throw new Error("Strategy app is not the canonical SwapVM router");
  if (record.aqua !== undefined && record.aqua.toLowerCase() !== deployment.aqua.toLowerCase()) {
    throw new Error("Strategy does not belong to the canonical Aqua registry");
  }
  if (!supportsPair(record, tokenIn, tokenOut)) throw new Error("Requested quote pair is not part of the strategy");
  if (amountIn <= 0n) throw new Error("Aqua quote amount must be positive");

  const calldata = buildAquaQuoteCalldata(record, tokenIn, tokenOut, amountIn);
  const { value, observations } = await rpc.requireAgreement<Hex>("eth_call", [{
    from: origin,
    to: deployment.swapVm,
    data: calldata,
  }, toHex(blockNumber)]);
  const [returnedAmountIn, amountOut, orderHash] = decodeFunctionResult({
    abi: deployedSwapVmAbi,
    functionName: "quote",
    data: value,
  });
  const invalidReasons: string[] = [];
  if (returnedAmountIn !== amountIn) invalidReasons.push("SwapVM quote did not preserve the requested exact input");
  if (amountOut <= 0n) invalidReasons.push("SwapVM quote returned no output");

  return {
    leg: {
      id: `aqua:${record.strategyHash}:${tokenIn}:${tokenOut}:${amountIn}`,
      provider: "canonical-aqua-swapvm",
      venue: "aqua",
      blockNumber,
      fixedBlock: true,
      tokenIn,
      tokenOut,
      amountIn,
      amountOut,
      executable: invalidReasons.length === 0,
      simulation: "not-run",
      containsAquaLiquidity: true,
      independenceVerified: true,
      liquiditySources: ["AQUA"],
      protocolFeeUsd: 0,
      invalidReasons,
      calldata,
      calldataPurpose: "quote",
      target: deployment.swapVm,
      strategyHash: record.strategyHash,
    },
    origin,
    returnedAmountIn,
    orderHash,
    observations,
  };
}