import { join } from "node:path";
import { getAddress, type Hash } from "viem";
import { analyzeTransaction } from "./analyzer.js";
import type { RpcPool } from "./rpc.js";
import { writeJson } from "./store.js";

export async function analyzeTransactionNormalized(rpc: RpcPool, hash: Hash): Promise<Record<string, unknown>> {
  const analysis = await analyzeTransaction(rpc, hash);
  const rawContracts = analysis.contracts as Record<string, unknown>;
  const contracts: Record<string, unknown> = {};
  for (const [address, value] of Object.entries(rawContracts)) contracts[getAddress(address)] = value;
  analysis.contracts = contracts;
  const directory = join("data", "raw", hash);
  await Promise.all([
    writeJson(join(directory, "contracts.json"), contracts),
    writeJson(join(directory, "analysis.json"), analysis),
  ]);
  return analysis;
}
