import { isHash } from "viem";
import { argument } from "../args.js";
import { ArchiveAwareRpcPool } from "../archive-aware-rpc.js";
import { loadConfig } from "../config.js";
import { stringify } from "../json.js";
import { analyzeTransactionNormalized } from "../normalized-analyzer.js";

const hash = argument("tx");
if (hash === undefined || !isHash(hash)) throw new Error("Usage: pnpm analyze:tx --tx <0x transaction hash>");
const config = loadConfig();
const analysis = await analyzeTransactionNormalized(new ArchiveAwareRpcPool(config.rpcUrls), hash);
console.log(stringify({
  hash: analysis.hash,
  status: analysis.status,
  blockNumber: analysis.blockNumber,
  blockTimestamp: analysis.blockTimestamp,
  topLevelSelector: analysis.topLevelSelector,
  actualFeeWei: (analysis.gas as { actualFeeWei: bigint }).actualFeeWei,
  traceComplete: (analysis.trace as { complete: boolean }).complete,
  output: `data/raw/${hash}/analysis.json`,
}));
