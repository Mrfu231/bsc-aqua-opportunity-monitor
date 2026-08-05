import "dotenv/config";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { DEFAULT_RESOLVERS } from "./constants.js";

const envSchema = z.object({
  BSC_RPC_URLS: z.string().default("https://bsc-dataseed.bnbchain.org,https://bsc-rpc.publicnode.com"),
  WALLET_ADDRESS: z.string().default("0x0000000000000000000000000000000000000000"),
  EXECUTION_ENABLED: z.string().default("false"),
  PRIVATE_KEY: z.string().optional(),
  CONFIRMATIONS: z.coerce.number().int().min(1).default(5),
  POLL_INTERVAL_MS: z.coerce.number().int().min(500).default(3000),
  START_BLOCK: z.coerce.bigint().default(113_385_825n),
  LOG_CHUNK_SIZE: z.coerce.bigint().min(1n).max(5000n).default(2000n),
  MAX_INPUT_USD: z.coerce.number().positive().default(100),
  MIN_NET_PROFIT_USD: z.coerce.number().nonnegative().default(3),
  MIN_PROFIT_BPS: z.coerce.number().int().nonnegative().default(100),
  QUOTE_NOTIONALS_USD: z.string().default("25,50,100"),
  MAX_GAS_GWEI: z.coerce.number().positive().default(3),
  STATE_MAX_AGE_BLOCKS: z.coerce.number().int().min(0).default(1),
  RESOLVER_ADDRESSES: z.string().default(DEFAULT_RESOLVERS.join(",")),
});

export interface Config {
  rpcUrls: string[];
  walletAddress: Address;
  executionEnabled: boolean;
  privateKey?: `0x${string}`;
  confirmations: number;
  pollIntervalMs: number;
  startBlock: bigint;
  logChunkSize: bigint;
  maxInputUsd: number;
  minNetProfitUsd: number;
  minProfitBps: number;
  quoteNotionalsUsd: number[];
  maxGasGwei: number;
  stateMaxAgeBlocks: number;
  resolverAddresses: Address[];
}

function parseQuoteNotionals(value: string, maxInputUsd: number): number[] {
  const notionals = [...new Set(value.split(",").map((item) => Number(item.trim())))];
  if (notionals.length === 0 || notionals.some((item) => !Number.isFinite(item) || item <= 0)) {
    throw new Error("QUOTE_NOTIONALS_USD must contain positive comma-separated numbers");
  }
  if (notionals.some((item) => item > maxInputUsd)) {
    throw new Error("QUOTE_NOTIONALS_USD cannot exceed MAX_INPUT_USD");
  }
  return notionals.sort((left, right) => left - right);
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const env = envSchema.parse(source);
  const rpcUrls = env.BSC_RPC_URLS.split(",").map((value) => value.trim()).filter(Boolean);
  const resolverValues = env.RESOLVER_ADDRESSES.split(",").map((value) => value.trim()).filter(Boolean);
  if (rpcUrls.length < 2) throw new Error("BSC_RPC_URLS must contain at least two endpoints");
  if (!isAddress(env.WALLET_ADDRESS)) throw new Error("WALLET_ADDRESS is not a valid address");
  if (resolverValues.some((value) => !isAddress(value))) throw new Error("RESOLVER_ADDRESSES contains an invalid address");
  if (env.PRIVATE_KEY !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(env.PRIVATE_KEY)) {
    throw new Error("PRIVATE_KEY must be a 32-byte hex value");
  }
  return {
    rpcUrls,
    walletAddress: getAddress(env.WALLET_ADDRESS),
    executionEnabled: env.EXECUTION_ENABLED === "true",
    ...(env.PRIVATE_KEY === undefined ? {} : { privateKey: env.PRIVATE_KEY as `0x${string}` }),
    confirmations: env.CONFIRMATIONS,
    pollIntervalMs: env.POLL_INTERVAL_MS,
    startBlock: env.START_BLOCK,
    logChunkSize: env.LOG_CHUNK_SIZE,
    maxInputUsd: env.MAX_INPUT_USD,
    minNetProfitUsd: env.MIN_NET_PROFIT_USD,
    minProfitBps: env.MIN_PROFIT_BPS,
    quoteNotionalsUsd: parseQuoteNotionals(env.QUOTE_NOTIONALS_USD, env.MAX_INPUT_USD),
    maxGasGwei: env.MAX_GAS_GWEI,
    stateMaxAgeBlocks: env.STATE_MAX_AGE_BLOCKS,
    resolverAddresses: resolverValues.map((value) => getAddress(value)),
  };
}