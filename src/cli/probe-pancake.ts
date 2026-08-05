import { formatUnits } from "viem";
import { loadConfig } from "../config.js";
import { ADDRESSES } from "../constants.js";
import { stringify } from "../json.js";
import { PancakeSmartRouterProvider } from "../pancake-quote-provider.js";
import { RpcPool } from "../rpc.js";

const config = loadConfig();
const rpc = new RpcPool(config.rpcUrls);
const blockNumber = await rpc.latestBlockNumber() - BigInt(config.confirmations);
const provider = new PancakeSmartRouterProvider({
  endpoints: config.rpcUrls,
  recipient: config.walletAddress,
  maxGasGwei: config.maxGasGwei,
});
const quote = await provider.quote({
  blockNumber,
  tokenIn: ADDRESSES.usdt,
  tokenOut: ADDRESSES.oneInch,
  amountIn: 25_000000000000000000n,
  excludedProtocols: ["AQUA"],
});

console.log(stringify({
  diagnosticOnly: true,
  pair: "USDT/1INCH",
  blockNumber,
  amountInUsdt: "25",
  amountOut1inch: formatUnits(quote.amountOut, 18),
  simulation: quote.simulation,
  liquiditySources: quote.liquiditySources,
  evidence: quote.evidence,
}));
