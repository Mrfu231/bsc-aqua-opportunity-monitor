import type { Address, Hex } from "viem";
import type { Opportunity } from "./types.js";

export interface EvaluationInput {
  id: string;
  blockNumber: bigint;
  maker: Address;
  taker: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  expectedAmountOut: bigint;
  executableDepth: bigint;
  target: Address;
  calldata: Hex;
  active: boolean;
  quoteSucceededOnTwoRpcs: boolean;
  kycRequirementSatisfied: boolean;
  requiresKycNft: boolean;
  gasUsd?: number;
  inputUsd?: number;
  outputUsd?: number;
  protocolFeeUsd?: number;
  minNetProfitUsd: number;
  maxInputUsd: number;
}

export function evaluateOpportunity(input: EvaluationInput): Opportunity {
  const invalidReasons: string[] = [];
  const selfLiquidity = input.maker.toLowerCase() === input.taker.toLowerCase();
  if (!input.active) invalidReasons.push("strategy is not active");
  if (!input.quoteSucceededOnTwoRpcs) invalidReasons.push("identical call did not succeed on two RPCs");
  if (input.requiresKycNft && !input.kycRequirementSatisfied) invalidReasons.push("tx.origin lacks required KYC NFT balance");
  if (input.executableDepth < input.amountIn) invalidReasons.push("insufficient executable depth");
  if (input.inputUsd !== undefined && input.inputUsd > input.maxInputUsd) invalidReasons.push("input exceeds configured risk cap");
  if (selfLiquidity) invalidReasons.push("maker equals taker: quoted output is funded by the same wallet, not external profit");

  const grossProfitUsd = input.inputUsd === undefined || input.outputUsd === undefined
    ? undefined
    : input.outputUsd - input.inputUsd;
  const netProfitUsd = grossProfitUsd === undefined
    ? undefined
    : grossProfitUsd - (input.gasUsd ?? 0) - (input.protocolFeeUsd ?? 0);
  if (netProfitUsd === undefined) invalidReasons.push("net profit cannot be proven without executable output and costs");
  else if (netProfitUsd < input.minNetProfitUsd) invalidReasons.push("net profit is below configured threshold");

  return {
    id: input.id,
    detectedAt: new Date().toISOString(),
    blockNumber: input.blockNumber,
    route: [input.tokenIn, input.target, input.tokenOut],
    maker: input.maker,
    taker: input.taker,
    tokenIn: input.tokenIn,
    tokenOut: input.tokenOut,
    amountIn: input.amountIn,
    expectedAmountOut: input.expectedAmountOut,
    ...(grossProfitUsd === undefined ? {} : { grossProfitUsd }),
    ...(input.gasUsd === undefined ? {} : { gasUsd: input.gasUsd }),
    ...(input.protocolFeeUsd === undefined ? {} : { protocolFeeUsd: input.protocolFeeUsd }),
    ...(netProfitUsd === undefined ? {} : { netProfitUsd }),
    executableDepth: input.executableDepth,
    takerRestriction: input.requiresKycNft ? "tx.origin must hold the configured KYC NFT" : "none decoded",
    simulation: input.quoteSucceededOnTwoRpcs ? "success" : "reverted",
    valid: invalidReasons.length === 0,
    invalidReasons,
    calldata: input.calldata,
    target: input.target,
  };
}
