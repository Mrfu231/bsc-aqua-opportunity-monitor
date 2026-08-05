import {
  decodeFunctionResult,
  encodeFunctionData,
  formatUnits,
  parseUnits,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { AquaScanner } from "../aqua-scanner.js";
import { quoteAquaStrategy } from "../aqua-quoter.js";
import { loadConfig } from "../config.js";
import { ANCHOR_TOKENS, TARGET_TOKENS, type TokenDefinition } from "../constants.js";
import { erc20Abi } from "../contracts.js";
import { verifyCanonicalDeployment } from "../deployment-integrity.js";
import { ExecutionAccessProbe } from "../execution-access.js";
import { errorMessage, stringify } from "../json.js";
import { PancakeSmartRouterProvider } from "../pancake-quote-provider.js";
import { evaluateQuoteCycle } from "../quote-engine.js";
import { RpcPool } from "../rpc.js";
import { appendJsonl } from "../store.js";
import type { ExecutionAccessSnapshot, StrategyRecord } from "../types.js";

interface QuoteOrigin {
  address: Address;
  accessPath: "direct" | "resolver";
}

interface QuoteRunSummary {
  timestamp: string;
  blockNumber: bigint;
  activeStrategies: number;
  eligiblePairs: number;
  attemptedNotionals: number;
  successfulNotionals: number;
  failedNotionals: number;
  cycleCandidates: number;
  validCycles: number;
  candidateOnly: true;
  executionEnabled: false;
}

function includesAddress(addresses: readonly Address[], candidate: Address): boolean {
  return addresses.some((address) => address.toLowerCase() === candidate.toLowerCase());
}

function strategyTokens(record: StrategyRecord): Address[] {
  if (record.initialTokens !== undefined && record.initialTokens.length >= 2) return record.initialTokens;
  if (record.order !== undefined) return [record.order.tokenA, record.order.tokenB];
  return [];
}

function selectQuoteOrigin(access: ExecutionAccessSnapshot): QuoteOrigin | undefined {
  if (access.directExecutable) return { address: access.direct.address, accessPath: "direct" };
  if (!access.resolverExecutable) return undefined;
  const resolver = access.resolvers.find((subject) => subject.verified && (subject.balance ?? 0n) > 0n);
  return resolver === undefined ? undefined : { address: resolver.address, accessPath: "resolver" };
}

async function readDecimals(
  rpc: RpcPool,
  token: Address,
  blockNumber: bigint,
  cache: Map<string, number>,
): Promise<number> {
  const key = token.toLowerCase();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "decimals" });
  const { value } = await rpc.requireAgreement<Hex>("eth_call", [{ to: token, data }, toHex(blockNumber)]);
  const decimals = Number(decodeFunctionResult({ abi: erc20Abi, functionName: "decimals", data: value }));
  cache.set(key, decimals);
  return decimals;
}

function matchingDefinitions(
  tokens: readonly Address[],
  definitions: readonly TokenDefinition[],
): TokenDefinition[] {
  return definitions.filter((definition) => includesAddress(tokens, definition.address));
}

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const scanner = new AquaScanner(rpc);
const pancake = new PancakeSmartRouterProvider({
  endpoints: config.rpcUrls,
  recipient: config.walletAddress,
  maxGasGwei: config.maxGasGwei,
});
const blockNumber = await scanner.safeHead(config.confirmations);
const deploymentIntegrity = await verifyCanonicalDeployment(rpc, blockNumber);
await appendJsonl("data/deployment-integrity.jsonl", deploymentIntegrity);

const records = await scanner.activeStrategyRecords();
const accessProbe = new ExecutionAccessProbe(
  rpc,
  config.walletAddress,
  config.resolverAddresses,
  blockNumber,
);
const decimalsCache = new Map<string, number>();
let eligiblePairs = 0;
let attemptedNotionals = 0;
let successfulNotionals = 0;
let failedNotionals = 0;
let cycleCandidates = 0;
let validCycles = 0;

for (const record of records) {
  const tokens = strategyTokens(record);
  const targets = matchingDefinitions(tokens, TARGET_TOKENS);
  const anchors = matchingDefinitions(tokens, ANCHOR_TOKENS);
  if (targets.length === 0 || anchors.length === 0) continue;

  const access = await accessProbe.assess(record);
  await appendJsonl("data/execution-access.jsonl", access);
  const origin = selectQuoteOrigin(access);
  for (const target of targets) {
    for (const anchor of anchors) {
      eligiblePairs += 1;
      if (origin === undefined) {
        failedNotionals += config.quoteNotionalsUsd.length;
        for (const notionalUsd of config.quoteNotionalsUsd) {
          attemptedNotionals += 1;
          await appendJsonl("data/quote-errors.jsonl", {
            timestamp: new Date().toISOString(),
            blockNumber,
            strategyId: record.id,
            strategyHash: record.strategyHash,
            target,
            anchor,
            notionalUsd,
            accessClassification: access.classification,
            error: "No verified direct or resolver origin can satisfy the strategy access gate",
          });
        }
        continue;
      }

      const anchorDecimals = await readDecimals(rpc, anchor.address, blockNumber, decimalsCache);
      for (const notionalUsd of config.quoteNotionalsUsd) {
        attemptedNotionals += 1;
        try {
          const amountIn = parseUnits(String(notionalUsd), anchorDecimals);
          const forward = await quoteAquaStrategy(
            rpc,
            record,
            anchor.address,
            target.address,
            amountIn,
            origin.address,
            blockNumber,
          );
          const reverse = await quoteAquaStrategy(
            rpc,
            record,
            target.address,
            anchor.address,
            forward.leg.amountOut,
            origin.address,
            blockNumber,
          );
          const roundTripInputUsd = Number(formatUnits(amountIn, anchorDecimals));
          const roundTripOutputUsd = Number(formatUnits(reverse.leg.amountOut, anchorDecimals));
          const invalidReasons = [...new Set([...forward.leg.invalidReasons, ...reverse.leg.invalidReasons])];
          await appendJsonl("data/aqua-quote-grid.jsonl", {
            quotedAt: new Date().toISOString(),
            blockNumber,
            strategyId: record.id,
            strategyHash: record.strategyHash,
            origin: origin.address,
            accessPath: origin.accessPath,
            accessClassification: access.classification,
            target,
            anchor,
            notionalUsd,
            forward,
            reverse,
            roundTripInputUsd,
            roundTripOutputUsd,
            grossRoundTripUsd: roundTripOutputUsd - roundTripInputUsd,
            executable: invalidReasons.length === 0,
            invalidReasons,
            diagnosticOnly: true,
            independentArbitrage: false,
            reason: "Both legs reuse the same Aqua strategy; an independent external route is required before profit evaluation",
          });
          if (access.directExecutable) {
            try {
              const pancakeFirst = await pancake.quote({
                blockNumber,
                tokenIn: anchor.address,
                tokenOut: target.address,
                amountIn,
                excludedProtocols: ["AQUA"],
              });
              const aquaSecond = await quoteAquaStrategy(
                rpc,
                record,
                target.address,
                anchor.address,
                pancakeFirst.amountOut,
                config.walletAddress,
                blockNumber,
              );
              const externalToAqua = evaluateQuoteCycle({
                id: `pancake-to-aqua:${record.strategyHash}:${notionalUsd}:${blockNumber}`,
                direction: "external-to-aqua",
                settlementToken: anchor.address,
                settlementDecimals: anchorDecimals,
                firstLeg: pancakeFirst,
                secondLeg: aquaSecond.leg,
                maxInputUsd: config.maxInputUsd,
                minNetProfitUsd: config.minNetProfitUsd,
                minProfitBps: config.minProfitBps,
              });
              const pancakeSecond = await pancake.quote({
                blockNumber,
                tokenIn: target.address,
                tokenOut: anchor.address,
                amountIn: forward.leg.amountOut,
                excludedProtocols: ["AQUA"],
              });
              const aquaToExternal = evaluateQuoteCycle({
                id: `aqua-to-pancake:${record.strategyHash}:${notionalUsd}:${blockNumber}`,
                direction: "aqua-to-external",
                settlementToken: anchor.address,
                settlementDecimals: anchorDecimals,
                firstLeg: forward.leg,
                secondLeg: pancakeSecond,
                maxInputUsd: config.maxInputUsd,
                minNetProfitUsd: config.minNetProfitUsd,
                minProfitBps: config.minProfitBps,
              });
              for (const cycle of [externalToAqua, aquaToExternal]) {
                cycleCandidates += 1;
                if (cycle.valid) validCycles += 1;
                await appendJsonl("data/cycle-candidates.jsonl", {
                  ...cycle,
                  strategyId: record.id,
                  strategyHash: record.strategyHash,
                  target,
                  anchor,
                  notionalUsd,
                  candidateOnly: true,
                  broadcastReady: false,
                  requiredNextCheck: "build Aqua swap calldata, then run atomic two-leg execution simulation",
                });
              }
            } catch (error) {
              await appendJsonl("data/quote-errors.jsonl", {
                timestamp: new Date().toISOString(),
                blockNumber,
                strategyId: record.id,
                strategyHash: record.strategyHash,
                target,
                anchor,
                notionalUsd,
                stage: "pancake-independent-cycle",
                error: errorMessage(error),
              });
            }
          }
          successfulNotionals += 1;
        } catch (error) {
          failedNotionals += 1;
          await appendJsonl("data/quote-errors.jsonl", {
            timestamp: new Date().toISOString(),
            blockNumber,
            strategyId: record.id,
            strategyHash: record.strategyHash,
            origin: origin.address,
            accessPath: origin.accessPath,
            target,
            anchor,
            notionalUsd,
            error: errorMessage(error),
          });
        }
      }
    }
  }
}

const summary: QuoteRunSummary = {
  timestamp: new Date().toISOString(),
  blockNumber,
  activeStrategies: records.length,
  eligiblePairs,
  attemptedNotionals,
  successfulNotionals,
  failedNotionals,
  cycleCandidates,
  validCycles,
  candidateOnly: true,
  executionEnabled: false,
};
await appendJsonl("data/quote-runs.jsonl", summary);
console.log(stringify(summary));