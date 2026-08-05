import { describe, expect, it } from "vitest";
import { assertExecutionUnlocked } from "../src/executor.js";
import { ADDRESSES } from "../src/constants.js";
import type { Config } from "../src/config.js";
import type { Opportunity } from "../src/types.js";

const config: Config = {
  rpcUrls: ["a", "b"],
  walletAddress: ADDRESSES.targetAccount,
  executionEnabled: false,
  confirmations: 5,
  pollIntervalMs: 3000,
  startBlock: 1n,
  logChunkSize: 100n,
  maxInputUsd: 100,
  minNetProfitUsd: 3,
  minProfitBps: 100,
  quoteNotionalsUsd: [25, 50, 100],
  maxGasGwei: 3,
  stateMaxAgeBlocks: 1,
  resolverAddresses: [],
};

const opportunity: Opportunity = {
  id: "valid",
  detectedAt: new Date(0).toISOString(),
  blockNumber: 10n,
  route: [],
  maker: ADDRESSES.targetAccount,
  taker: ADDRESSES.oneInchExecutor,
  tokenIn: ADDRESSES.qqqb,
  tokenOut: ADDRESSES.usdt,
  amountIn: 1n,
  expectedAmountOut: 2n,
  netProfitUsd: 2,
  gasUsd: 0.01,
  executableDepth: 5n,
  takerRestriction: "none",
  simulation: "success",
  valid: true,
  invalidReasons: [],
  calldata: "0x1234",
  target: ADDRESSES.swapVm,
};

describe("execution lock", () => {
  it("refuses execution by default before touching a key", () => {
    expect(() => assertExecutionUnlocked(config, opportunity, {
      latestBlock: 10n,
      evaluatedBlock: 10n,
      simulationSucceeded: true,
      balanceAndAllowanceSufficient: true,
      nonceReserved: true,
    }, true)).toThrow(/EXECUTION_ENABLED is false/u);
  });
});
