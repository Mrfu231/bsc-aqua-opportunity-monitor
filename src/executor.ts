import type { Config } from "./config.js";
import type { Opportunity } from "./types.js";

export interface ExecutionFreshness {
  latestBlock: bigint;
  evaluatedBlock: bigint;
  simulationSucceeded: boolean;
  balanceAndAllowanceSufficient: boolean;
  nonceReserved: boolean;
}

export function assertExecutionUnlocked(
  config: Config,
  opportunity: Opportunity,
  freshness: ExecutionFreshness,
  explicitLiveConfirmation: boolean,
): void {
  if (!config.executionEnabled) throw new Error("Execution lock: EXECUTION_ENABLED is false");
  if (!explicitLiveConfirmation) throw new Error("Execution lock: --confirm-live is required");
  if (config.privateKey === undefined) throw new Error("Execution lock: PRIVATE_KEY is absent");
  if (!opportunity.valid) throw new Error("Execution lock: opportunity is invalid");
  if (!freshness.simulationSucceeded) throw new Error("Execution lock: fresh identical-calldata simulation failed");
  if (!freshness.balanceAndAllowanceSufficient) throw new Error("Execution lock: balance or allowance is insufficient");
  if (!freshness.nonceReserved) throw new Error("Execution lock: nonce is not exclusively reserved");
  if (freshness.latestBlock - freshness.evaluatedBlock > BigInt(config.stateMaxAgeBlocks)) {
    throw new Error("Execution lock: evaluated state is stale");
  }
  if ((opportunity.netProfitUsd ?? Number.NEGATIVE_INFINITY) < config.minNetProfitUsd) {
    throw new Error("Execution lock: net profit is below threshold");
  }
  if ((opportunity.gasUsd ?? Number.POSITIVE_INFINITY) < 0) throw new Error("Execution lock: invalid gas estimate");
}

// Broadcasting is intentionally absent in this research release. Any future
// broadcaster must call assertExecutionUnlocked immediately before signing and
// must re-read state, re-simulate identical calldata, and reserve the nonce.
