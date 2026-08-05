import { formatUnits, type Address, type Hash, type Hex } from "viem";

export type QuoteVenue = "aqua" | "external";
export type CycleDirection = "external-to-aqua" | "aqua-to-external";
export type QuoteSimulation = "not-run" | "success" | "reverted" | "rpc-disagreement";
export type QuoteCalldataPurpose = "quote" | "execution";

export interface QuoteRpcObservation {
  endpoint: string;
  ok: boolean;
  amountOut?: string;
  routeFingerprint?: string;
  blockHash?: Hex;
  calldataHash?: Hex;
  target?: Address;
  gasEstimate?: string;
  nativeTokenUsd?: number;
  error?: string;
}

export interface QuoteEvidence {
  liquiditySources: string[];
  routeFingerprint?: string;
  gasEstimate?: string;
  gasPriceWei?: string;
  nativeTokenUsd?: number;
  observations?: QuoteRpcObservation[];
}

export interface QuoteLeg {
  id: string;
  provider: string;
  venue: QuoteVenue;
  blockNumber: bigint;
  fixedBlock: boolean;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  amountOut: bigint;
  executable: boolean;
  simulation: QuoteSimulation;
  gasUsd?: number;
  protocolFeeUsd?: number;
  containsAquaLiquidity: boolean;
  independenceVerified: boolean;
  liquiditySources: string[];
  invalidReasons: string[];
  evidence?: QuoteEvidence;
  calldata?: Hex;
  calldataPurpose: QuoteCalldataPurpose;
  target?: Address;
  strategyHash?: Hash;
}

export interface ExternalQuoteRequest {
  blockNumber: bigint;
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  excludedProtocols: string[];
}

export interface ExternalQuoteProvider {
  readonly name: string;
  quote(request: ExternalQuoteRequest): Promise<QuoteLeg>;
}

export interface CycleEvaluationInput {
  id: string;
  direction: CycleDirection;
  settlementToken: Address;
  settlementDecimals: number;
  firstLeg: QuoteLeg;
  secondLeg: QuoteLeg;
  maxInputUsd: number;
  minNetProfitUsd: number;
  minProfitBps: number;
}

export interface CycleEvaluation {
  id: string;
  evaluatedAt: string;
  direction: CycleDirection;
  blockNumber: bigint;
  firstLeg: QuoteLeg;
  secondLeg: QuoteLeg;
  inputUsd: number;
  outputUsd: number;
  grossProfitUsd: number;
  totalCostsUsd?: number;
  netProfitUsd?: number;
  profitBps: number;
  valid: boolean;
  invalidReasons: string[];
}

function sameAddress(left: Address, right: Address): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function evaluateQuoteCycle(input: CycleEvaluationInput): CycleEvaluation {
  const invalidReasons: string[] = [];
  const legs = [input.firstLeg, input.secondLeg];
  if (!sameAddress(input.firstLeg.tokenIn, input.settlementToken)) invalidReasons.push("cycle does not start in the settlement token");
  if (!sameAddress(input.secondLeg.tokenOut, input.settlementToken)) invalidReasons.push("cycle does not end in the settlement token");
  if (!sameAddress(input.firstLeg.tokenOut, input.secondLeg.tokenIn)) invalidReasons.push("quote legs do not connect through the same asset");
  if (input.firstLeg.amountOut !== input.secondLeg.amountIn) invalidReasons.push("second-leg input does not exactly equal first-leg output");
  if (input.firstLeg.blockNumber !== input.secondLeg.blockNumber) invalidReasons.push("quote legs were not evaluated at the same block");
  if (!legs.every((leg) => leg.fixedBlock)) invalidReasons.push("at least one quote is not pinned to the evaluation block");
  if (!legs.every((leg) => leg.executable)) invalidReasons.push("at least one quote leg is not executable");
  if (!legs.every((leg) => leg.calldataPurpose === "execution" && leg.calldata !== undefined && leg.target !== undefined)) {
    invalidReasons.push("at least one quote leg lacks executable transaction calldata");
  }
  if (!legs.every((leg) => leg.simulation === "success")) {
    invalidReasons.push("at least one quote leg lacks a successful execution simulation");
  }
  if (legs.filter((leg) => leg.venue === "aqua").length !== 1 || legs.filter((leg) => leg.venue === "external").length !== 1) {
    invalidReasons.push("a cycle must contain exactly one Aqua leg and one external leg");
  }
  const expectedVenues: [QuoteVenue, QuoteVenue] = input.direction === "external-to-aqua"
    ? ["external", "aqua"]
    : ["aqua", "external"];
  if (input.firstLeg.venue !== expectedVenues[0] || input.secondLeg.venue !== expectedVenues[1]) {
    invalidReasons.push("quote leg order does not match the declared cycle direction");
  }
  if (legs.some((leg) => leg.liquiditySources.length === 0)) invalidReasons.push("at least one quote leg has no liquidity-source evidence");
  if (legs.some((leg) => leg.venue === "external" && !leg.independenceVerified)) {
    invalidReasons.push("external route independence is not verified");
  }
  if (legs.some((leg) => leg.venue === "external" && leg.containsAquaLiquidity)) {
    invalidReasons.push("external route reuses Aqua liquidity and is not an independent arbitrage leg");
  }
  for (const leg of legs) invalidReasons.push(...leg.invalidReasons.map((reason) => `${leg.provider}: ${reason}`));

  const inputUsd = Number(formatUnits(input.firstLeg.amountIn, input.settlementDecimals));
  const outputUsd = Number(formatUnits(input.secondLeg.amountOut, input.settlementDecimals));
  const grossProfitUsd = outputUsd - inputUsd;
  const profitBps = inputUsd === 0 ? Number.NEGATIVE_INFINITY : (grossProfitUsd / inputUsd) * 10_000;
  if (inputUsd <= 0) invalidReasons.push("cycle input must be positive");
  if (inputUsd > input.maxInputUsd) invalidReasons.push("cycle input exceeds configured risk cap");

  const costs = legs.flatMap((leg) => [leg.gasUsd, leg.protocolFeeUsd]);
  const costsProven = costs.every((cost): cost is number => cost !== undefined && Number.isFinite(cost) && cost >= 0);
  const totalCostsUsd = costsProven ? costs.reduce<number>((total, cost) => total + (cost ?? 0), 0) : undefined;
  const netProfitUsd = totalCostsUsd === undefined ? undefined : grossProfitUsd - totalCostsUsd;
  if (!costsProven) invalidReasons.push("execution costs are not fully proven");
  if (netProfitUsd !== undefined && netProfitUsd < input.minNetProfitUsd) invalidReasons.push("net profit is below configured threshold");
  if (profitBps < input.minProfitBps) invalidReasons.push("gross return is below configured basis-point threshold");

  return {
    id: input.id,
    evaluatedAt: new Date().toISOString(),
    direction: input.direction,
    blockNumber: input.firstLeg.blockNumber,
    firstLeg: input.firstLeg,
    secondLeg: input.secondLeg,
    inputUsd,
    outputUsd,
    grossProfitUsd,
    ...(totalCostsUsd === undefined ? {} : { totalCostsUsd }),
    ...(netProfitUsd === undefined ? {} : { netProfitUsd }),
    profitBps,
    valid: invalidReasons.length === 0,
    invalidReasons: [...new Set(invalidReasons)],
  };
}